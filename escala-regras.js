/* ===================================================================
   REGRAS DA ESCALA - Tambaqui de Banda

   Arquivo UNICO de regras. A grade manual e o gerador automatico usam
   este mesmo codigo, para nao existirem duas versoes das regras.

   Nao fala com o Supabase e nao mexe na tela: entra um objeto com os
   dados, sai a lista de problemas. Isso e o que permite testar tudo
   em escala-testes.html sem banco e sem login.

   Semana = domingo a sabado (acordo coletivo).
   =================================================================== */

const Regras = (function () {
  'use strict';

  // ---------------------------------------------------------------
  // datas: tudo em texto 'AAAA-MM-DD', sem fuso. Manaus e UTC-4 e o
  // Date do navegador ja mordeu esse projeto antes.
  // ---------------------------------------------------------------
  const DIA_MS = 86400000;

  function emDias(iso) {                       // 'AAAA-MM-DD' -> numero
    const [a, m, d] = iso.split('-').map(Number);
    return Date.UTC(a, m - 1, d) / DIA_MS;
  }
  function deDias(n) {                         // numero -> 'AAAA-MM-DD'
    const dt = new Date(n * DIA_MS);
    return dt.toISOString().slice(0, 10);
  }
  function maisDias(iso, n) { return deDias(emDias(iso) + n); }
  function diaSemana(iso) { return (emDias(iso) + 4) % 7; }   // 1970-01-01 foi quinta
  function listaDeDatas(ini, fim) {
    const out = [];
    for (let n = emDias(ini); n <= emDias(fim); n++) out.push(deDias(n));
    return out;
  }
  function dataBR(iso) { const [a, m, d] = iso.split('-'); return `${d}/${m}/${a}`; }

  const NOMES_DIA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

  // ---------------------------------------------------------------
  // horarios
  // ---------------------------------------------------------------
  function hhmmEmMin(h) {
    if (!h) return null;
    const [a, b] = h.split(':').map(Number);
    return a * 60 + b;
  }
  function inicioMin(t) { return hhmmEmMin(t.hora_inicio); }
  function fimMin(t) {                          // vira a meia-noite => soma 24h
    const i = hhmmEmMin(t.hora_inicio), f = hhmmEmMin(t.hora_fim);
    if (i === null || f === null) return null;
    return f <= i ? f + 1440 : f;
  }
  // Jornada = tempo no relogio menos o intervalo.
  function jornadaMin(t) {
    const i = inicioMin(t), f = fimMin(t);
    if (i === null || f === null) return 0;
    return f - i - (t.intervalo_min || 0);
  }

  // ---------------------------------------------------------------
  // HORA NOTURNA e TETO DA SEMANA
  // Das 22h as 05h a hora de relogio vale 52min30s (art. 73 da CLT),
  // entao duas horas ali viram 2h17 de jornada. Os turnos que fecham a
  // casa a meia-noite pegam exatamente essas duas horas.
  //
  // Teto da semana (EC 141/2026): 42h ate 15/12/2027, 40h dali em
  // diante. A semana e de domingo a sabado.
  // ---------------------------------------------------------------
  const NOITE_DE = 22 * 60, NOITE_ATE = 29 * 60;   // 22:00 as 05:00 do dia seguinte
  const FATOR_NOTURNO = 60 / 52.5;

  function minutosNoturnos(t) {
    const i = inicioMin(t), f = fimMin(t);
    if (i === null || f === null) return 0;
    let soma = 0;
    for (let k = -1; k <= 1; k++) {
      const de = NOITE_DE + k * 1440, ate = NOITE_ATE + k * 1440;
      soma += Math.max(0, Math.min(f, ate) - Math.max(i, de));
    }
    return soma;
  }

  // Jornada contando a hora noturna reduzida. O intervalo sai do pedaco
  // de dia: quem fecha a casa nao faz intervalo depois das 22h.
  function jornadaComNoturnaMin(t) {
    const bruta = jornadaMin(t);
    if (bruta <= 0) return 0;
    const noturno = Math.min(minutosNoturnos(t), bruta);
    return Math.round((bruta - noturno) + noturno * FATOR_NOTURNO);
  }

  function tetoSemanalMin(iso) { return (iso >= '2027-12-16' ? 40 : 42) * 60; }

  function emHoras(min) {
    const m = Math.max(0, Math.round(min));
    return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
  }

  // ---------------------------------------------------------------
  // o contexto que entra
  //   pessoas   [{id,nome,cargo_id,tipo_escala,turma,turno_fixo,hora_limite,
  //               turnos_permitidos,status,tipo_contrato}]
  //   turnos    [{codigo,nome,hora_inicio,hora_fim,intervalo_min,tipo_escala,
  //               trabalha,especial}]
  //   cargos    [{id,nome,setor_id,pessoas_previstas}]
  //   cobertura [{cargo_id,dia_semana,rotulo,turnos,minimo,cargos_extra,extra_pessoas,
  //               extra_so_na_folga,extra_acumula}]
  //   feriados  [{data,tipo}]
  //   coberturas [{funcionario_id,cargo_id,data_inicio,data_fim,
  //                dias_semana,turno,ativo}]   quem cobre quem (item 10)
  //   dias      { 'pessoaId|AAAA-MM-DD': 'M' }   o mes sendo montado
  //   prefixo   { 'pessoaId|AAAA-MM-DD': 'M' }   dias ja fechados antes do mes
  //   visitantes [pessoa]   gente de OUTRA unidade que vem cobrir aqui; o
  //               dia dela chega em `dias` (no turno daqui) e a cobertura
  //               em `coberturas`, um dia por linha. Nao se cobra dela
  //               nenhuma regra pessoal - isso e da escala da casa dela.
  //   saidas    [{pessoa_id,cod,dias,sempre,coberto}]  gente DAQUI que cobre
  //               a folga de alguem em outra unidade (so para avisar)
  //   inicio,fim 'AAAA-MM-DD'
  // ---------------------------------------------------------------

  const LIMITE_11H = 11 * 60;
  const LIMITE_35H = 35 * 60;
  const MAX_SEGUIDOS = 6;

  // ---------------------------------------------------------------
  // FG - folga concedida (regra 11)
  // -------------------------------------------------------------
  // Quando sobra gente num dia (o salao tem 40 turnos para 35
  // necessarios), o supervisor pode dar um dia a mais de folga. E
  // RODIZIO MANUAL: o gerador nunca poe FG sozinho.
  //
  // Ela NAO e falta e NAO e desconto: vale como dia cumprido para a
  // conta da semana. Mas tambem NAO entra nas folgas obrigatorias -
  // as 2 folgas (ou 3, no 4x3) continuam sendo F. Entao a semana de
  // quem recebeu uma FG fica 4 trabalhados + 1 FG + 2 F.
  //
  // FC - folga compensatoria do feriado (22/12/2026): mesma conta. Ela
  // entra no lugar de um dia de TRABALHO (escala-compensa.js). Contada
  // como ausencia, o gerador soltava a semana como se fosse de ferias
  // e saia 5 dias + FC + 1 folga - 58 erros no teste de janeiro.
  // ---------------------------------------------------------------
  const CONCEDIDAS = ['FG', 'FC'];
  const ehConcedida = (cod) => CONCEDIDAS.indexOf(cod) >= 0;

  // Folga de verdade. Ferias, atestado e falta tambem sao dia parado, mas
  // nao sao folga: nao podem gastar o teto de domingos de ninguem.
  const FOLGAS = ['F', 'FC', 'FG', 'BH'];
  const ehFolga = (cod) => FOLGAS.indexOf(cod) >= 0;

  // Teto de domingos de FOLGA por mes civil. Quem e 4x3 folga 3 dias por
  // semana, entao cabe um a mais.
  const tetoDomingos = (p) => ((p && p.tipo_escala) === '4x3' ? 2 : 1);

  // A lista de dias de folga permitidos so vale quando cabe as folgas da
  // semana (2 na 5x2, 3 na 4x3); mais curta que isso, o gerador a ignora.
  function folgaFixaVale(p) {
    const dp = p && p.dias_folga_permitidos;
    if (!dp || !dp.length) return false;
    return new Set(dp).size >= ((p.tipo_escala === '4x3') ? 3 : 2);
  }
  // Quem tem folga presa em dias que nao incluem domingo nunca pode
  // folgar domingo: a regra 5 nao se cobra dela.
  function podeFolgarDomingo(p) {
    if (!folgaFixaVale(p)) return true;
    return p.dias_folga_permitidos.indexOf(0) >= 0;
  }

  // ---------------------------------------------------------------
  // ESCALA 12x36 - dia sim, dia nao
  // 12 horas de porta a porta e 36 de descanso: a pessoa trabalha um
  // dia e folga o seguinte, sem parar. Os turnos A (10:00 as 22:00) e
  // B (12:00 as 00:00) ja sao assim - 12h de porta a porta, e de um
  // dia de trabalho ao proximo dao exatamente 36h.
  //
  // Quem decide QUAL dia e a turma da pessoa (o campo Grupo de dias).
  // O setor guarda o comeco do ciclo: a data (rev_inicio) e a turma
  // que trabalha nela (rev_grupo). Dai em diante as turmas se alternam
  // a cada dia, e o ciclo ATRAVESSA a semana - a turma que pega um
  // domingo folga no domingo seguinte.
  //
  // Nao e 5x2 nem 4x3. A semana nao fecha num numero fixo de dias (da
  // 4 numa semana e 3 na outra) e as folgas nunca ficam coladas. Por
  // isso as regras de semana, de folga colada e de teto de domingos
  // NAO valem para a 12x36. Ver a regra 10b em escala-gerador.js.
  //
  // Com mais de duas turmas no setor, a de rev_grupo pega os dias
  // pares e todas as outras juntas pegam os impares.
  // ---------------------------------------------------------------
  // A escala de trabalho e do CARGO, nao de cada pessoa: garcom novo ja
  // nasce com a do cargo dele e ninguem precisa lembrar de marcar um por
  // um. O campo da ficha continua valendo se o cargo estiver em branco.
  function tipoEscalaDe(pessoa, cargo) {
    return (cargo && cargo.tipo_escala)
        || (pessoa && pessoa.tipo_escala)
        || '5x2';
  }

  // ---------------------------------------------------------------
  // MUDANCA DE CARGO COM DATA (21/12/2026)
  // A Elinara foi cumim ate 27/12 e caixa a partir de 28/12. O RH
  // consulta a escala para as horas e para fiscalizacao, entao os dias
  // de antes tem de continuar sendo de cumim. A ficha guarda o cargo
  // anterior e o ultimo dia nele; o cargo da ficha vale depois disso.
  // ---------------------------------------------------------------
  function cargoEm(p, iso) {
    if (p && p.cargo_anterior_id && p.cargo_anterior_ate && iso <= p.cargo_anterior_ate) {
      return p.cargo_anterior_id;
    }
    return p ? p.cargo_id : null;
  }
  // o dia e do cargo anterior?
  function noCargoAnterior(p, iso) {
    return !!(p && p.cargo_anterior_id && p.cargo_anterior_ate && iso <= p.cargo_anterior_ate);
  }

  // ---------------------------------------------------------------
  // ESCALA "ate4" - ate 4 dias por semana, com folga extra
  // Para cargo em que sobra gente: o dia da casa manda, nao o relogio
  // da pessoa. Pede NO MAXIMO 4 dias de trabalho e NO MINIMO 3 folgas,
  // em vez dos "exatamente 4 e exatamente 3" da 4x3. Quem fica com 3
  // dias ganhou folga extra - nao e erro, e a folga pode cair em
  // qualquer dia, sexta e sabado inclusive.
  //
  // Quem fica com o 4o dia e rodizio: ver 'quarto-dia' no gerador.
  // ---------------------------------------------------------------
  const EH_ATE4 = (pessoa, cargo) => tipoEscalaDe(pessoa, cargo) === 'ate4';

  // dias de trabalho e de folga que a escala pede por semana
  function ritmoDe(escala) {
    if (escala === 'ate4') return { trabalho: 4, folgas: 3, exato: false };
    if (escala === '4x3') return { trabalho: 4, folgas: 3, exato: true };
    return { trabalho: 5, folgas: 2, exato: true };
  }

  // Como a escala aparece nas telas.
  function nomeEscala(escala) {
    return escala === 'ate4' ? 'Ate 4 dias' : escala;
  }
  const EH_12X36 = (pessoa, cargo) => tipoEscalaDe(pessoa, cargo) === '12x36';

  function revezamentoDe(setor) {
    if (!setor || !setor.rev_inicio || !setor.rev_grupo) return null;
    return {
      inicio: String(setor.rev_inicio).slice(0, 10),
      grupo: String(setor.rev_grupo).trim(),
    };
  }

  // Devolve uma funcao pessoa -> ciclo da 12x36 (ou null). Precisa das
  // tres coisas juntas: a pessoa ser 12x36, ter turma (grupo de dias) e
  // o setor dela ter o comeco do ciclo preenchido. Faltando qualquer
  // uma, o gerador nao inventa: o validador e que avisa o que falta.
  function revezamentoPorPessoa(setores, cargos) {
    const porSetor = {};
    (setores || []).forEach(s => {
      const r = revezamentoDe(s);
      if (r) porSetor[s.id] = r;
    });
    const cargoPor = {};
    (cargos || []).forEach(c => { cargoPor[c.id] = c; });
    if (!Object.keys(porSetor).length) return () => null;
    return (p) => {
      const c = p && cargoPor[p.cargo_id];
      if (!EH_12X36(p, c) || !String(p.grupo_dias || '').trim()) return null;
      return (c && porSetor[c.setor_id]) || null;
    };
  }

  // true = escalada nesse dia, false = folga.
  function revezaTrabalha(rev, grupoDaPessoa, iso) {
    const par = ((emDias(iso) - emDias(rev.inicio)) % 2 + 2) % 2;
    const meu = String(grupoDaPessoa || '').trim() === rev.grupo;
    return par === 0 ? meu : !meu;
  }

  // Todo domingo do mes civil de `iso`, ele incluido.
  function domingosDoMes(iso) {
    const [a, m] = iso.split('-').map(Number);
    const out = [];
    for (let d = 1; d <= 31; d++) {
      const dia = `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (dia.slice(0, 7) !== iso.slice(0, 7)) break;
      if (deDias(emDias(dia)) !== dia) break;          // 31 de fevereiro e afins
      if (diaSemana(dia) === 0) out.push(dia);
    }
    return out;
  }

  // Os meses civis que a janela toca, inteiros ou nao: 'AAAA-MM'.
  function mesesTocados(ini, fim) {
    const out = [];
    let a = Number(ini.slice(0, 4)), m = Number(ini.slice(5, 7));
    for (let i = 0; i < 24; i++) {
      const ym = `${a}-${String(m).padStart(2, '0')}`;
      out.push(ym);
      if (ym >= fim.slice(0, 7)) break;
      m++; if (m > 12) { m = 1; a++; }
    }
    return out;
  }

  function validar(ctx) {
    const turnoPor = {};
    (ctx.turnos || []).forEach(t => { turnoPor[t.codigo] = t; });

    const cargoPor = {};
    (ctx.cargos || []).forEach(c => { cargoPor[c.id] = c; });

    // Teto de dias seguidos de trabalho: do setor, quando ele diz;
    // senao o da casa. O Salao usa 5, o resto 6.
    const setorPor = {};
    (ctx.setores || []).forEach(x => { setorPor[x.id] = x; });
    function maxSeguidosDe(p) {
      const c = cargoPor[p && p.cargo_id];
      const st = c && setorPor[c.setor_id];
      const n = st && Number(st.max_dias_seguidos);
      return (n && n > 0) ? n : MAX_SEGUIDOS;
    }

    // Diarias que o gestor dispensou a mao. E pontual: vale para AQUELA
    // data, aquele cargo e aquele rotulo, e para mais nada - nao vira
    // regra do dia da semana nem do mes seguinte. Serve para o dia em
    // que ele olha e sabe que a casa se vira sem chamar ninguem.
    const dispensaPor = {};
    (ctx.dispensas || []).forEach(x => {
      dispensaPor[x.data + '|' + x.cargo_id + '|' + (x.rotulo || '')] = x;
    });
    const dispensaDe = (iso, cid, rot) =>
      dispensaPor[iso + '|' + cid + '|' + (rot || '')] || null;

    // Setor em rodizio da hora de entrada: ali o horario e do dia, nao
    // da pessoa, e o "Turno de sempre" da ficha nao vale como cobranca.
    function rodiziaTurnoDe(p) {
      const c = cargoPor[p && p.cargo_id];
      const st = c && setorPor[c.setor_id];
      return !!(st && st.rodizio_turno);
    }

    // ---------------------------------------------------------------
    // DIAS COM HORARIO ESPECIAL - dois jeitos diferentes
    // ---------------------------------------------------------------
    // TURNO UNICO (25/12, 01/01): a casa abre so a noite e existe UM
    //   turno, que vale para todo mundo. Ninguem fica no horario de
    //   sempre dele.
    //
    // FECHA MAIS CEDO (24/12, 31/12): a casa abre so o almoco, mas cada
    //   um entra no horario normal dele - Turma A 10:00, Turma B 12:00,
    //   M 08:00, I 11:36 - e TODOS saem na mesma hora. Como as pessoas
    //   continuam em A e em B de verdade, a cobertura do dia e a normal
    //   do dia da semana, e as linhas "Turma A" e "Turma B" valem
    //   igual a qualquer outra quinta.
    //
    // So o turno unico precisa daquela escolha de qual cobertura vale
    // no dia (o rotulo que atravessa o dia, a caixinha dos setores que
    // abrem): e para ela que essa regra nasceu.
    const especialDe = {};       // data -> codigo do turno (turno unico)
    const fechaCedoDe = {};      // data -> hora de saida, 'HH:MM'
    (ctx.especiais || []).forEach(e => {
      if (e.tipo === 'fecha_cedo' || (!e.turno_codigo && e.hora_fim)) {
        if (e.hora_fim) fechaCedoDe[e.data] = String(e.hora_fim).slice(0, 5);
        return;
      }
      const t = turnoPor[e.turno_codigo];
      if (t && t.trabalha) especialDe[e.data] = e.turno_codigo;
    });

    // Quanto ela trabalha naquele dia, ja com a hora noturna reduzida.
    // Em dia que fecha mais cedo nao existe hora noturna nenhuma: todo
    // mundo sai antes das 22h.
    function jornadaDoDia(iso, t) {
      const h = fechaCedoDe[iso];
      if (!h) return jornadaComNoturnaMin(t);
      const i = inicioDoDia(iso, t), f = fimDoDia(iso, t);
      if (i === null || f === null || f <= i) return 0;
      const inter = Number(t.intervalo_min || 0) || 0;
      return Math.max(0, (f - i) - inter);
    }

    // Quem trabalha em cada dia especial, pelo turno de origem: em 24 e
    // 25 de dezembro o pessoal da noite, em 31 e 01 o da manha. Quem
    // nao aparece em lista nenhuma fica livre - e o caso do Salao, que
    // rodizia a hora de entrada.
    const origemDoDia = {};
    const origemListada = new Set();
    (ctx.especiais || []).forEach(e => {
      const l = e.turnos_origem;
      if (!l || !l.length) return;
      origemDoDia[e.data] = new Set(l);
      l.forEach(c => origemListada.add(c));
    });
    const temOrigem = Object.keys(origemDoDia).length > 0;

    // Setores que nao abrem no dia, e setores que abrem mesmo que o
    // turno de sempre da gente deles nao seja o do dia.
    const foraNoDiaSetor = {}, abreNoDiaSetor = {};
    (ctx.especiais || []).forEach(e => {
      if ((e.setores_fora || []).length) foraNoDiaSetor[e.data] = new Set(e.setores_fora);
      if ((e.setores_abrem || []).length) abreNoDiaSetor[e.data] = new Set(e.setores_abrem);
    });
    const setorDaPessoa = (p) => {
      const c = cargoPor[p && p.cargo_id];
      return c ? c.setor_id : null;
    };

    function foraPelaOrigem(p, iso) {
      const st = setorDaPessoa(p);
      const fora = foraNoDiaSetor[iso];
      if (fora && st && fora.has(st)) return true;
      if (!temOrigem) return false;
      const abre = abreNoDiaSetor[iso];
      if (abre && st && abre.has(st)) return false;
      // Dia SEM lista nao restringe ninguem: a lista so diz quem
      // trabalha nos dias de festa, nao quem trabalha na vida.
      const aqui = origemDoDia[iso];
      if (!aqui) return false;
      // grupo de fim de ano escolhido na ficha vence o turno
      const g = grupoFestaEm(p, iso);
      if (g !== null) return !g;
      const meu = p && p.turno_padrao;
      if (!meu || !origemListada.has(meu)) return false;   // livre
      return !aqui.has(meu);
    }

    // O dia de festa convoca o turno inteiro: "todo turno do jantar
    // trabalha 24 e 25, e todo turno da manha 31 e 01".
    function convocadaNoDia(p, iso) {
      if (!temOrigem || !origemDoDia[iso]) return false;
      if (foraPelaOrigem(p, iso)) return false;
      const st = setorDaPessoa(p);
      const abre = abreNoDiaSetor[iso];
      if (abre && st && abre.has(st)) return true;
      if (grupoFestaEm(p, iso) === true) return true;
      const meu = p && p.turno_padrao;
      return !!meu && origemListada.has(meu);
    }

    // Em dia que fecha mais cedo, quem nao e de setor que rodizia a
    // hora de entrada vai todo mundo para o turno do dia.
    const baseFechaCedo = {};
    (ctx.especiais || []).forEach(e => {
      if (fechaCedoDe[e.data] && e.turno_codigo) baseFechaCedo[e.data] = e.turno_codigo;
    });

    // A hora em que a pessoa ENTRA naquele dia. Em dia que fecha mais
    // cedo todo mundo entra na hora do turno do dia - o Salao tambem
    // (decidido em 15/12/2026: garcons e cumins entram 08:00 em 24 e
    // 31/12). A turma (A/B) continua gravada, para a cobertura por
    // turma; muda so a hora.
    function inicioDoDia(iso, t) {
      const i = inicioMin(t);
      const h = fechaCedoDe[iso], b = turnoPor[baseFechaCedo[iso]];
      if (!h || !b || i === null || i >= hhmmEmMin(h)) return i;
      const ib = inicioMin(b);
      return ib === null ? i : Math.min(i, ib);
    }
    const minEmHHMM = (m) => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':'
      + String(m % 60).padStart(2, '0');

    // A hora em que a pessoa SAI naquele dia. Em dia que fecha mais
    // cedo e a hora do dia, nao a do turno dela: e isso que o descanso
    // de 11h e as 35h tem de usar.
    function fimDoDia(iso, t) {
      const h = fechaCedoDe[iso];
      if (!h) return fimMin(t);
      const f = fimMin(t), lim = hhmmEmMin(h);
      if (f === null) return null;
      const i = inicioMin(t);
      // o turno comeca depois da hora de fechar? entao nao e desse dia
      if (i !== null && i >= lim) return f;
      return Math.min(f, lim);
    }

    const feriadoEm = {};
    (ctx.feriados || []).forEach(f => { feriadoEm[f.data] = f; });

    const datas = listaDeDatas(ctx.inicio, ctx.fim);
    const pessoas = (ctx.pessoas || []).filter(p => p.status !== 'desligado'
                                                 && p.tipo_contrato !== 'diarista');

    const pessoaPorId = {};
    (ctx.pessoas || []).forEach(p => { pessoaPorId[p.id] = p; });

    // o que esta GRAVADO para a pessoa no dia, olhando primeiro o mes e
    // depois o prefixo (os dias que vieram da escala anterior, ja fechados)
    const codigoCru = (pid, iso) => {
      const k = pid + '|' + iso;
      if (ctx.dias && k in ctx.dias) return ctx.dias[k];
      if (ctx.prefixo && k in ctx.prefixo) return ctx.prefixo[k];
      return null;
    };
    // o que VALE no dia. Ferias e afastamento vencem o que esta gravado,
    // igual a grade e a impressao - as tres tem que mostrar a mesma coisa.
    const codigoEm = (pid, iso) =>
      afastadoEm(pessoaPorId[pid], iso) || codigoCru(pid, iso);
    const trabalhaEm = (pid, iso) => {
      const t = turnoPor[codigoEm(pid, iso)];
      return !!(t && t.trabalha);
    };

    // quem esta em setor que reveza dia sim, dia nao (ver revezamentoDe)
    const revezamentoDaPessoa = revezamentoPorPessoa(ctx.setores, ctx.cargos);

    // as turmas (grupo_dias) que existem de verdade no setor da pessoa
    const turmasCache = {};
    function turmasDoSetor(ctx, p) {
      const c = (ctx.cargos || []).filter(x => x.id === p.cargo_id)[0];
      const sid = c && c.setor_id;
      if (turmasCache[sid]) return turmasCache[sid];
      const meus = new Set((ctx.cargos || [])
        .filter(x => x.setor_id === sid).map(x => x.id));
      const out = new Set();
      (ctx.pessoas || []).forEach(f => {
        const g = String(f.grupo_dias || '').trim();
        if (g && meus.has(f.cargo_id)) out.add(g);
      });
      return (turmasCache[sid] = out);
    }

    const problemas = [];
    // excecoes combinadas com a equipe (descanso de 11h em 24 e 31/12)
    const acordos = [];
    const acordadoEm = {};
    (ctx.especiais || []).forEach(e => { if (e.descanso_acordado) acordadoEm[e.data] = true; });
    const avisar = (regra, nivel, p, data, texto) => problemas.push({
      regra, nivel, pessoa_id: p ? p.id : null, pessoa: p ? p.nome : null, data, texto,
    });

    // =============================================================
    // regras por pessoa
    // =============================================================
    const cargoPorId = {};
    (ctx.cargos || []).forEach(c => { cargoPorId[c.id] = c; });

    pessoas.forEach(p => {
      const escala = tipoEscalaDe(p, cargoPorId[p.cargo_id]);
      const escalaDaFicha = escala;
      const reveza = revezamentoDaPessoa(p);

      // 12x36 sem o cadastro completo: o sistema nao tem como saber em
      // que dias ela entra, e ela sairia sem escala nenhuma. De quem
      // esta fora o periodo inteiro (ferias, afastamento) nao se cobra:
      // ela nao tem dia nenhum nesta escala.
      // a turma que comeca o rodizio tem de ser uma turma que existe de
      // verdade: "Almoco" escrito diferente do que esta nas fichas
      // inverteria o rodizio inteiro sem avisar ninguem
      if (reveza && !turmasDoSetor(ctx, p).has(reveza.grupo)) {
        avisar(2, 'erro', p, ctx.inicio,
          `o setor dela comeca o rodizio na turma "${reveza.grupo}", que nao existe `
          + `em ninguem deste setor. As turmas aqui sao: `
          + `${[...turmasDoSetor(ctx, p)].join(', ') || '(nenhuma)'}. `
          + `Abra Setores, edite o setor e escolha uma da lista.`);
      }

      if (EH_12X36(p, cargoPorId[p.cargo_id]) && !reveza
          && !foraDoPeriodoTodo(p, ctx.inicio, ctx.fim)) {
        avisar(2, 'erro', p, ctx.inicio, !String(p.grupo_dias || '').trim()
          ? 'e 12x36 mas esta sem turma: preencha "Grupo de dias" na ficha dela. '
            + 'Sem turma o sistema nao sabe em que dias ela entra.'
          : 'e 12x36 mas o setor dela esta sem o comeco do rodizio. Abra Setores, '
            + 'edite o setor e preencha a data de inicio e a turma que trabalha nela.');
      }

      // ---- dia a dia: codigo valido, turno permitido, ausencia ----
      datas.forEach(iso => {
        const cod = codigoEm(p.id, iso);

        // regra 9 - a pessoa esta de ferias ou afastada neste dia, mas a
        // escala salva ainda da trabalho a ela. A tela ja mostra FE/AT; o
        // que sobrou e lixo da geracao anterior, que some ao gerar de novo.
        const ausente = afastadoEm(p, iso);
        if (ausente) {
          const velho = turnoPor[codigoCru(p.id, iso)];
          const comoEsta = { FE: 'de ferias', AT: 'afastada (atestado)', AF: 'afastada',
                             SC: 'sem contrato (fora do periodo do temporario ou ja desligada)' }[ausente] || 'fora';
          // afastamento sem data de volta (INSS, Outros): o AF ja manda em
          // tudo e ninguem vai gerar a escala de novo so por isso - o
          // aviso repetia em cada dia ate o fim do periodo (Leticia, 17/12)
          if (velho && velho.trabalha && !ehAfastINSS(p)) {
            avisar(9, 'aviso', p, iso,
              `${dataBR(iso)}: esta ${comoEsta} neste dia, mas a escala salva ainda da ${codigoCru(p.id, iso)}. Gere de novo para limpar.`);
          }
          return;
        }

        if (!cod) {
          avisar(0, 'erro', p, iso, `${dataBR(iso)}: dia em branco.`);
          return;
        }
        const t = turnoPor[cod];
        if (!t) {
          avisar(10, 'erro', p, iso, `${dataBR(iso)}: codigo "${cod}" nao existe nesta unidade.`);
          return;
        }
        if (!t.trabalha) {
          // regra 10 - dia de folga permitido para esta pessoa. So a folga
          // comum entra: ferias, atestado e falta nao se escolhe, e a folga
          // concedida (FG) e uma data combinada a parte.
          // Folga de dia de festa nao conta: em 24 e 25 so trabalha o
          // jantar, em 31 e 01 so a manha, e setor fechado nao abre. Nao
          // foi ela que escolheu folgar nesse dia da semana.
          const dp = p.dias_folga_permitidos;
          if (cod === 'F' && dp && dp.length && !dp.includes(diaSemana(iso))
              && !foraPelaOrigem(p, iso)) {
            avisar(10, 'erro', p, iso,
              `${dataBR(iso)}: folgou ${NOMES_DIA[diaSemana(iso)].toLowerCase()}, `
              + `que nao esta nos dias de folga dela (${dp.map(i => NOMES_DIA[i].toLowerCase()).join(', ')}).`);
          }
          return;                                // nada mais a checar num dia parado
        }

        // Dia com horario especial: a casa abre so um periodo e existe UM
        // turno, que vale para todo mundo. Nesse dia nao se cobra da
        // pessoa o turno de sempre dela, a lista dela, nem o tipo de
        // escala do turno - o M e turno de 5x2, mas em 24/12 ele e de
        // todos, inclusive de quem faz 4x3 ou "ate 4 dias". Quem NAO
        // estiver no turno do dia e pego pela regra 15.
        // O horario limite continua valendo: esse e limite da pessoa.
        const turnoUnicoDoDia = especialDe[iso];
        // Em dia que FECHA MAIS CEDO quem entra tarde demais para
        // render o dia vem no horario de abertura (a cozinheira da
        // noite, que entra 15:00, chega 08:00 em 24/12). O turno dela
        // no cadastro continua sendo o da noite, entao nao se cobra
        // dela o horario de sempre naquele dia.
        const ehOTurnoDoDia = (turnoUnicoDoDia !== undefined && cod === turnoUnicoDoDia)
                           || fechaCedoDe[iso] !== undefined;

        // regra 10 - turno permitido para esta pessoa. O codigo de
        // "trabalho em outra unidade" nao entra: ele vem da cobertura
        // entre unidades, nao da lista de turnos da ficha.
        // Nos dias do cargo anterior a ficha de hoje (turno, lista) nao
        // vale: a Elinara cumim fazia A/B, a Elinara caixa faz M/I/N.
        if (!ehOTurnoDoDia && !t.outra_unidade_id && !noCargoAnterior(p, iso)) {
          if (p.turno_fixo && cod !== p.turno_fixo) {
            avisar(10, 'erro', p, iso,
              `${dataBR(iso)}: tem turno fixo ${p.turno_fixo} e recebeu ${cod}.`);
          }
          const lista = p.turnos_permitidos;
          if (lista && lista.length && !lista.includes(cod)) {
            avisar(10, 'erro', p, iso,
              `${dataBR(iso)}: ${cod} nao esta na lista de turnos dela.`);
          }
          // sem lista escolhida a mao, o turno do cadastro e o dela.
          // Fica como aviso: da para por outro turno de proposito num dia.
          if (!p.turno_fixo && !(lista && lista.length) && p.turno_padrao
              && !t.especial && cod !== p.turno_padrao && !rodiziaTurnoDe(p)) {
            avisar(10, 'aviso', p, iso,
              `${dataBR(iso)}: o turno dela no cadastro e ${p.turno_padrao} e recebeu ${cod}.`);
          }
          if (t.especial && !(lista && lista.includes(cod))) {
            avisar(10, 'erro', p, iso,
              `${dataBR(iso)}: ${cod} (${t.nome}) e de pessoa nomeada, e ela nao esta na lista.`);
          }
          // turno marcado a mao na ficha vence o tipo de escala do turno:
          // o cumim que estuda e vem de manha (M, de 5x2) na semana de aula
          if (t.tipo_escala && t.tipo_escala !== escala && !(lista && lista.includes(cod))) {
            avisar(10, 'erro', p, iso,
              `${dataBR(iso)}: ${cod} e turno de ${t.tipo_escala} e ela e ${escala}.`);
          }
        }
        // o limite e da PESSOA e vale sempre - mas a hora que importa
        // e a de saida NAQUELE dia: em dia que fecha mais cedo ate a
        // Turma B sai as 17:24, e aí o limite nao e furado
        // Natal e Ano Novo sao excecao para TODAS as restricoes de
        // horario (10/12/2026): quem tem horario fixo 08-17 e e do grupo
        // do Ano Novo trabalha o jantar de 01/01 como os outros.
        const fDia = fimDoDia(iso, t);
        if (p.hora_limite && fDia !== null && !ehOTurnoDoDia) {
          const lim = hhmmEmMin(p.hora_limite);
          if (fDia > (lim <= hhmmEmMin(t.hora_inicio) ? lim + 1440 : lim)) {
            const saiEm = fechaCedoDe[iso] || t.hora_fim.slice(0, 5);
            avisar(10, 'erro', p, iso,
              `${dataBR(iso)}: nao pode sair depois das ${p.hora_limite.slice(0, 5)} e ${cod} sai as ${saiEm}.`);
          }
        }
      });

      // ---- regra 4: no maximo 6 dias seguidos ----
      // comeca 7 dias antes do mes para pegar a virada
      let seguidos = 0, inicioSeq = null;
      for (let n = emDias(ctx.inicio) - 7; n <= emDias(ctx.fim); n++) {
        const iso = deDias(n);
        if (trabalhaEm(p.id, iso)) {
          if (!seguidos) inicioSeq = iso;
          seguidos++;
          const teto = maxSeguidosDe(p);
          if (seguidos === teto + 1 && n >= emDias(ctx.inicio)) {
            avisar(4, 'erro', p, iso,
              `${seguidos} dias seguidos de trabalho, de ${dataBR(inicioSeq)} a ${dataBR(iso)}. O maximo e ${teto}.`);
          }
        } else {
          seguidos = 0;
        }
      }

      // ---- regras 6 e 7: 11h entre jornadas, 35h em volta da folga unica ----
      for (let n = emDias(ctx.inicio) - 1; n < emDias(ctx.fim); n++) {
        const iso = deDias(n);
        const t1 = turnoPor[codigoEm(p.id, iso)];
        if (!t1 || !t1.trabalha) continue;
        // em dia que fecha mais cedo vale a hora de saida DO DIA
        const f1 = fimDoDia(iso, t1);
        if (f1 === null) continue;
        const fimAbs = n * 1440 + f1;

        for (const salto of [1, 2]) {
          const iso2 = deDias(n + salto);
          if (n + salto > emDias(ctx.fim)) break;
          const t2 = turnoPor[codigoEm(p.id, iso2)];
          if (!t2 || !t2.trabalha || inicioMin(t2) === null) continue;   // ainda de folga
          const ent2 = inicioDoDia(iso2, t2), entra2 = minEmHHMM(ent2);
          const sai1 = minEmHHMM(f1);
          const folga = (n + salto) * 1440 + ent2 - fimAbs;

          if (salto === 1 && folga < LIMITE_11H && acordadoEm[iso2]) {
            // Dia em que todos entram cedo por acordo com a equipe (24 e
            // 31/12): nao e aviso, e excecao combinada. Vai para a lista
            // do RH, que ainda tem de lancar as horas.
            acordos.push({ pessoa_id: p.id, nome: p.nome, data: iso2,
              faltam: LIMITE_11H - folga,
              texto: `sai ${t1.codigo} as ${sai1} de ${dataBR(iso)} e entra ${t2.codigo} as ${entra2} de ${dataBR(iso2)}: ${(folga / 60).toFixed(1)}h de descanso. RH: lancar ${emHoras(LIMITE_11H - folga)} como hora extra.` });
          } else if (salto === 1 && folga < LIMITE_11H) {
            // Art. 66 da CLT. Faltando descanso, as horas que faltaram
            // se pagam como hora extra - nao e proibicao, e nao vale
            // chamar diarista por isso. Aviso, para o RH lancar.
            const faltam = LIMITE_11H - folga;
            avisar(6, 'aviso', p, iso2,
              `sai ${t1.codigo} as ${sai1} de ${dataBR(iso)} e entra ${t2.codigo} as ${entra2} de ${dataBR(iso2)}: ${(folga / 60).toFixed(1)}h de descanso, o minimo e 11h.`
              + ` RH: lancar ${emHoras(faltam)} como hora extra.`);
          }
          if (salto === 2 && folga < LIMITE_35H) {
            // Sumula 110 do TST: faltando as 35h em volta da folga unica,
            // as horas se pagam como extra - nao e proibicao. Por isso
            // AVISO, e o gerador nem tenta evitar: nao vale chamar
            // diarista por causa disto.
            avisar(7, 'aviso', p, iso2,
              `folga unica em ${dataBR(deDias(n + 1))} entre ${t1.codigo} de ${dataBR(iso)} e ${t2.codigo} de ${dataBR(iso2)}: ${(folga / 60).toFixed(1)}h, o minimo em volta de folga unica e 35h. O que faltar se paga como hora extra.`);
          }
          break;                                  // so interessa o proximo dia trabalhado
        }
      }

      // ---- 12x36: no lugar da semana da 5x2/4x3 ----
      // A 12x36 nao tem numero fixo de dias na semana nem folga colada,
      // entao as regras 2 e 3 dariam erro falso em toda semana. O que se
      // confere aqui e so se o dia gravado bate com a turma.
      if (reveza) {
        semanasInteiras(ctx.inicio, ctx.fim).forEach(dom => {
          const fora = [];
          for (let i = 0; i < 7; i++) {
            const iso = maisDias(dom, i);
            if (afastadoEm(p, iso)) continue;        // ferias e afastamento mandam mais
            const cod = codigoEm(p.id, iso);
            if (!cod) continue;                      // dia em branco: nao cobra
            const t = turnoPor[cod];
            if (!t) continue;
            if (!t.trabalha && !ehFolga(cod)) continue;   // atestado, falta, banco de horas
            if (t.trabalha !== revezaTrabalha(reveza, p.grupo_dias, iso)) {
              fora.push(NOMES_DIA[i] + ' ' + dataBR(iso).slice(0, 5));
            }
          }
          if (fora.length) {
            avisar(2, 'aviso', p, dom,
              `semana de ${dataBR(dom)}: ${fora.join(', ')} fora do rodizio da turma `
              + `${p.grupo_dias}. Se foi de proposito, esta certo assim.`);
          }
        });
      }

      // ---- regras 2 e 3: folgas da semana ----
      // (a 12x36 nao tem semana fixa: a conferencia dela esta acima)
      if (!reveza) semanasInteiras(ctx.inicio, ctx.fim).forEach(dom => {
        const semana = [];
        for (let i = 0; i < 7; i++) semana.push(maisDias(dom, i));

        // Semana com ferias, afastamento ou dia de festa que nao e dela
        // no meio nao e semana de trabalho: a conta da 5x2/4x3 nao fecha
        // nela e cobrar daria erro falso. O dia de festa entra aqui
        // porque ela esta parada por ordem de quem monta a escala - em
        // 24 e 25 so trabalha o jantar, em 31 e 01 so a manha.
        // Dia de festa que nao e dela CONTA COMO FOLGA (10/12/2026): quem
        // folga 24 e 25/12 trabalha os outros 5 dias. So o estoque, com
        // folga fixa em rodizio, fica sem conferencia nessas semanas - o
        // supervisor acerta a folga deles a mao.
        if (semana.some(iso => afastadoEm(p, iso))) return;
        if (folgaDoRodizio(p, dom) !== null
            && semana.some(iso => foraPelaOrigem(p, iso) || origemDoDia[iso])) return;

        let trab = 0, folgasF = [], ausencias = 0, concedidas = 0, branco = 0;
        semana.forEach((iso, i) => {
          const cod = codigoEm(p.id, iso);
          if (!cod) { branco++; return; }
          const t = turnoPor[cod];
          if (!t) return;
          if (t.trabalha) trab++;
          else if (cod === 'F') folgasF.push(i);
          else if (ehConcedida(cod)) concedidas++;  // FG, FC: dia cumprido
          else ausencias++;                       // FE, AT, FT, BH
        });
        if (branco) return;                       // semana incompleta: nao cobra

        // semana inteira no cargo anterior: o ritmo e o daquele cargo
        // (a Elinara cumim era "ate 4"; caixa e 5x2)
        const escala = noCargoAnterior(p, semana[6])
          ? tipoEscalaDe(p, cargoPorId[p.cargo_anterior_id]) : escalaDaFicha;
        const r = ritmoDe(escala);
        const devidos = r.trabalho, folgasDevidas = r.folgas;
        const regra = escala === '5x2' ? 2 : 3;
        const extra = (ausencias ? ` + ${ausencias} de ausencia` : '')
          + (concedidas ? ` + ${concedidas} de folga concedida` : '');

        if (r.exato) {
          if (trab + ausencias + concedidas !== devidos) {
            avisar(regra, 'erro', p, dom,
              `semana de ${dataBR(dom)}: ${trab} dia(s) de trabalho${extra}, a ${nomeEscala(escala)} pede ${devidos}.`);
          }
          if (folgasF.length !== folgasDevidas) {
            avisar(regra, 'erro', p, dom,
              `semana de ${dataBR(dom)}: ${folgasF.length} folga(s), a ${nomeEscala(escala)} pede ${folgasDevidas}.`);
          }
        } else {
          // ate4: so o teto e cobrado. Menos dias que isso e folga
          // extra, e folga extra nao e erro.
          if (trab + ausencias + concedidas > devidos) {
            avisar(regra, 'erro', p, dom,
              `semana de ${dataBR(dom)}: ${trab} dia(s) de trabalho${extra}, a ${nomeEscala(escala)} aceita no maximo ${devidos}.`);
          }
          if (folgasF.length < folgasDevidas) {
            avisar(regra, 'erro', p, dom,
              `semana de ${dataBR(dom)}: ${folgasF.length} folga(s), a ${nomeEscala(escala)} pede pelo menos ${folgasDevidas}.`);
          }
        }

        // As folgas da semana podem ser seguidas ou separadas: o que se
        // cobra e a QUANTIDADE (2 na 5x2, 3 na 4x3), ja conferida acima.
        // Ficar juntas continua sendo melhor para quem trabalha, entao o
        // gerador ainda prefere - mas nao e regra e nao vira erro.
      });

      // ---- regra 5: domingo de folga ----
      // Fora do Salao (10/12/2026): ciclo de 3 domingos trabalhados e 1
      // de folga. O estoque (folga fixa em rodizio) fica de fora: com o
      // rodizio dele um dos dois folga todo domingo.
      const domExato = !reveza && !rodiziaTurnoDe(p) && folgaDoRodizio(p, ctx.inicio) === null;
      if (domExato) {
        // Ciclo de 3 domingos trabalhados e 1 de folga: em cada 4 domingos
        // seguidos, exatamente 1 de folga. Conta ate 3 domingos para tras
        // que estejam gravados (a semana importada de 06/12).
        const doms = listaDeDatas(ctx.inicio, ctx.fim).filter(iso => diaSemana(iso) === 0);
        const seq = [];
        if (doms.length) {
          for (let k = 3; k >= 1; k--) {
            const iso = maisDias(doms[0], -7 * k);
            if (codigoEm(p.id, iso)) seq.push(iso); else seq.length = 0;
          }
        }
        doms.forEach(iso => seq.push(iso));
        let jaDisse = false, jaAvisou = false;
        for (let i = 0; i < seq.length && !jaDisse; i++) {
          const W = seq.slice(i, i + 4);
          if (!W.some(iso => iso >= ctx.inicio)) continue;
          let folgas = 0, fora = false, branco = false;
          W.forEach(iso => {
            const cod = codigoEm(p.id, iso);
            if (!cod) { branco = true; return; }
            const t = turnoPor[cod];
            if (cod === 'F') folgas++;
            else if (t && !t.trabalha) fora = true;
          });
          const faixa = `domingos de ${dataBR(W[0]).slice(0, 5)} a ${dataBR(W[W.length - 1]).slice(0, 5)}`;
          if (folgas > 1) {
            // Domingo de folga A MAIS nao fere a lei (ela pede 1 a cada 3
            // semanas): e excecao ao rodizio, como a Kamilla adiantada
            // para 17/01 depois do 27/12 (23/12/2026). Vira aviso, nao
            // erro. A regra continua trabalhar 3 e folgar 1: o gerador
            // segue com o teto de 1 por janela (domingo# no gerador) e so
            // passa dele quando nao existe escala sem isso.
            // um aviso so por pessoa, e ele nao cala o erro de "nenhum de
            // folga" numa janela mais adiante
            if (!jaAvisou) avisar(5, 'aviso', p, W[0], `${faixa}: ${folgas} de folga. Excecao ao combinado de trabalhar 3 e folgar 1.`);
            jaAvisou = true;
          } else if (!folgas && W.length === 4 && !fora && !branco && podeFolgarDomingo(p)) {
            avisar(5, 'erro', p, W[0], `${faixa}: nenhum de folga. O combinado e trabalhar 3 e folgar 1.`);
            jaDisse = true;
          }
        }
      }
      // (Salao: a regra antiga, pelo menos 1 em mes civil inteiro)
      // O mes e cobrado na escala que tem o ULTIMO domingo dele, somando
      // os domingos que ficaram na escala anterior. Com escala de 4
      // semanas quase nenhum mes cabe inteiro numa janela so, e a regra
      // nunca era conferida (17/12/2026).
      if (!domExato && folgaDoRodizio(p, ctx.inicio) === null) mesesQueFecham(ctx.inicio, ctx.fim).forEach(({ rotulo, domingos }) => {
        if (!podeFolgarDomingo(p)) return;                         // folga presa fora do domingo
        if (!domingos.every(iso => codigoEm(p.id, iso))) return;   // mes com buraco (entrou no meio)
        const folgou = domingos.some(iso => !trabalhaEm(p.id, iso));
        if (!folgou) {
          avisar(5, 'erro', p, domingos[domingos.length - 1],
            `trabalhou os ${domingos.length} domingos de ${rotulo}. O acordo pede pelo menos 1 de folga por mes.`);
        }
      });

      // Nao existe teto de domingos de folga: o minimo e 1 por mes
      // (regra 5, acima) e nao ha maximo. Folgar mais domingos e bom,
      // nao e problema.

      // ---- regra 15: dia com horario especial ----
      // Alem do turno, o dia pode dizer QUEM trabalha, pelo horario de
      // sempre de cada um: 24 e 25 sao do pessoal da noite, 31 e 01 do
      // da manha. Quem esta escalado no dia do outro grupo e erro.
      Object.keys(origemDoDia).forEach(iso => {
        if (iso < ctx.inicio || iso > ctx.fim) return;
        const trab = trabalhaEm(p.id, iso);
        if (trab && foraPelaOrigem(p, iso)) {
          const lista = [...origemDoDia[iso]].join(', ');
          avisar(15, 'erro', p, iso,
            `${dataBR(iso)}: neste dia trabalha quem e do turno ${lista},`
            + ` e o turno de sempre dela e ${p.turno_padrao || '(nenhum)'}.`);
          return;
        }
        // o contrario: o dia convoca o turno inteiro e ela esta de folga
        if (!trab && convocadaNoDia(p, iso) && !afastadoEm(p, iso)) {
          avisar(15, 'erro', p, iso,
            `${dataBR(iso)}: neste dia trabalha todo o turno ${p.turno_padrao},`
            + ` e ela esta de folga.`);
        }
      });

      // ---- turno do dia que fecha mais cedo ----
      // Todo mundo entra no mesmo horario nesse dia - o Salao tambem,
      // desde 15/12/2026: em 24 e 31/12 nao existe Turma A e B.
      Object.keys(baseFechaCedo).forEach(iso => {
        if (iso < ctx.inicio || iso > ctx.fim) return;
        const cod = codigoEm(p.id, iso);
        if (!cod) return;
        const t = turnoPor[cod];
        if (!t || !t.trabalha) return;
        if (cod === baseFechaCedo[iso]) return;
        // turno de cobertura nomeada (C, CB...): diz QUEM cobre, e nesse
        // dia segue o horario do dia - a Jessica com C no 31/12
        if (t.especial) return;
        avisar(15, 'erro', p, iso,
          `${dataBR(iso)} a casa fecha ${fechaCedoDe[iso]} e todo mundo entra`
          + ` no turno ${baseFechaCedo[iso]}, e ela esta em ${cod}.`);
      });

      // Dia em que a casa abre so um periodo. Naquele dia existe UM
      // turno e mais nenhum: quem trabalha, trabalha nele.
      Object.keys(especialDe).forEach(iso => {
        if (iso < ctx.inicio || iso > ctx.fim) return;
        const cod = codigoEm(p.id, iso);
        if (!cod) return;
        const t = turnoPor[cod];
        if (!t || !t.trabalha) return;                 // folga, ferias, atestado: tudo bem
        if (cod === especialDe[iso]) return;
        avisar(15, 'erro', p, iso,
          `${dataBR(iso)} e dia de horario especial: so existe o turno`
          + ` ${especialDe[iso]}, e ela esta em ${cod}.`);
      });

      // ---- regra 14: teto de horas da semana ----
      // EC 141/2026: 42h por semana ate 15/12/2027, 40h dali em diante.
      // Soma so a jornada (sem o intervalo) e conta a hora noturna
      // reduzida: das 22h as 05h a hora de relogio vale 52min30s, entao
      // duas horas ali viram 2h17.
      //
      // Passar do teto NAO e proibido: o que exceder e hora extra ou
      // banco de horas. Por isso e aviso, e o gerador nem olha.
      semanasInteiras(ctx.inicio, ctx.fim).forEach(dom => {
        let min = 0, completa = true;
        for (let i = 0; i < 7; i++) {
          const iso = maisDias(dom, i);
          const cod = codigoEm(p.id, iso);
          if (!cod) { completa = false; break; }
          const t = turnoPor[cod];
          // em dia que fecha mais cedo a jornada e menor: a casa manda
          // todo mundo embora na mesma hora
          if (t && t.trabalha) min += jornadaDoDia(iso, t);
        }
        if (!completa) return;                  // semana pela metade nao se cobra
        const teto = tetoSemanalMin(dom);
        if (min <= teto) return;
        avisar(14, 'aviso', p, dom,
          `semana de ${dataBR(dom)}: ${emHoras(min)} de jornada, o teto e ${emHoras(teto)}`
          + ` (a hora noturna ja conta reduzida). As ${emHoras(min - teto)} que passam`
          + ` sao hora extra ou banco de horas.`);
      });
    });

    // =============================================================
    // regra 8: cobertura minima, dia a dia
    // =============================================================
    // ---------------------------------------------------------------
    // COBERTURA NO DIA COM HORARIO ESPECIAL
    // Nenhum cargo pode ficar sem cobertura exigida. A cobertura de
    // cada cargo e a do turno EQUIVALENTE ao turno do dia, decidida em
    // tres passos, nesta ordem:
    //
    //   1. Se algum rotulo do cargo aceita o turno do dia, valem esses
    //      - e so esses. (Caixa, Cozinha, ASG... e o "Total do dia" do
    //      Salao, que nao nomeia turno.)
    //   2. Se nenhum aceita, valem os rotulos cujo turno ATRAVESSA O
    //      DIA (entra antes das 14:00 e sai depois das 21:00 - o I e o
    //      C), cumpridos no turno do dia. (Chefe de bar, cozinheira
    //      chefe, copeiro de louca.)
    //   3. Se nenhum aceita e o turno e de um periodo so, o cargo nao e
    //      exigido - salvo se o setor dele estiver marcado em
    //      "setores_abrem" naquele dia. (Estoque e caixa do delivery.)
    // ---------------------------------------------------------------
    const ATRAVESSA_ATE = 14 * 60, ATRAVESSA_DE = 21 * 60;
    function atravessaODia(cod) {
      const t = turnoPor[cod];
      if (!t || !t.trabalha) return false;
      const i = inicioMin(t), f = fimMin(t);
      return i !== null && f !== null && i < ATRAVESSA_ATE && f > ATRAVESSA_DE;
    }
    const abreNoDia = {};        // iso -> Set de setor_id que abre assim mesmo
    (ctx.especiais || []).forEach(e => {
      abreNoDia[e.data] = new Set(e.setores_abrem || []);
    });

    // Numeros proprios de um dia especial: no cadastro do dia da para
    // dizer, cargo a cargo, o minimo e o maximo daquele dia. Em branco
    // vale a cobertura normal do dia da semana. Serve para o dia que
    // abre so um periodo e pede menos gente que uma sexta inteira.
    const ajustesDe = {};
    (ctx.especiais || []).forEach(e => {
      (e.ajustes || []).forEach(x => {
        ajustesDe[e.data + '|' + x.cargo_id + '|' + (x.rotulo || '')] = x;
      });
    });
    const temAjuste = Object.keys(ajustesDe).length > 0;
    function comAjuste(iso, c) {
      if (!temAjuste) return c;
      const a = ajustesDe[iso + '|' + c.cargo_id + '|' + (c.rotulo || '')];
      if (!a) return c;
      const fora = Object.assign({}, c);
      if (a.minimo !== null && a.minimo !== undefined && a.minimo !== '') {
        fora.minimo = Number(a.minimo);
      }
      if ('maximo' in a) fora.maximo = (a.maximo === '' ? null : a.maximo);
      if ('ideal' in a) fora.ideal = (a.ideal === '' ? null : a.ideal);
      fora.ajustado = true;
      return fora;
    }

    const valeCob = coberturaVale(ctx.cobertura);
    function coberturaDoDia(iso, ds) {
      const fechados = foraNoDiaSetor[iso];
      const todas = (ctx.cobertura || []).filter(c => {
        if (c.dia_semana !== ds) return false;
        if (!valeCob(c, iso)) return false;       // outra data de inicio
        // setor fechado neste dia nao e cobrado e nao vira diaria
        if (fechados) {
          const cgc = cargoPor[c.cargo_id];
          if (cgc && fechados.has(cgc.setor_id)) return false;
        }
        return true;
      }).map(c => comAjuste(iso, c))
        // "Vale ate" do substituto: depois da data ele nao cobre mais
        .map(c => (c.extra_ate && iso > c.extra_ate && (c.cargos_extra || []).length)
          ? Object.assign({}, c, { cargos_extra: [] }) : c);
      // Dia de UM turno so: turno unico (25/12, 01/01) ou dia que fecha
      // cedo com turno de todos (24/12, 31/12). Desde 15/12/2026 o Salao
      // tambem: nesses dias nao existe Turma A e B, so o turno do dia.
      const esp = especialDe[iso] !== undefined ? especialDe[iso] : baseFechaCedo[iso];
      if (esp === undefined) return todas;

      const aceita = (c) => !c.turnos || !c.turnos.length || c.turnos.indexOf(esp) >= 0;
      const porCargo = {};
      todas.forEach(c => { (porCargo[c.cargo_id] = porCargo[c.cargo_id] || []).push(c); });

      const fora = [];
      Object.keys(porCargo).forEach(cid => {
        const rs = porCargo[cid];
        const diretos = rs.filter(aceita);
        if (diretos.length) { fora.push.apply(fora, diretos); return; }   // passo 1
        const largos = rs.filter(c => (c.turnos || []).some(atravessaODia));
        if (largos.length) { fora.push.apply(fora, largos); return; }     // passo 2
        const st = (cargoPor[cid] || {}).setor_id;                        // passo 3
        if (st && (abreNoDia[iso] || new Set()).has(st)) fora.push.apply(fora, rs);
      });
      return fora;
    }

    const porDia = {};          // iso -> cargo_id -> rotulo -> {minimo, tem, falta}
    const diarias = [];         // o que falta vira diaria, nao erro

    const genteDoCargo = {};
    pessoas.forEach(p => {
      (genteDoCargo[p.cargo_id] = genteDoCargo[p.cargo_id] || []).push(p);
    });

    // ---- item 10: quem cobre quem -------------------------------
    // No dia da cobertura a pessoa conta no cargo coberto e SAI da
    // contagem do cargo dela. As regras de descanso dela ja foram
    // cobradas acima, sem mudanca: cobrir nao muda a jornada.
    const cobrePara = {};     // 'pessoaId|iso' -> {cargo_id, turno}
    const quemCobre = {};     // 'cargoId|iso'  -> [{pessoa, turno}]
    // Onde a pessoa REALMENTE esta naquele dia, para a tela e a
    // impressao mostrarem a mesma coisa que a conta da cobertura.
    // sai = true: deixou o cargo dela (cobertura a mao ou troca).
    // sai = false: acumula - responde pelo posto sem sair do dela.
    const posto = {};         // 'pessoaId|iso' -> {cargo_id, rotulo, sai}
    (ctx.coberturas || []).forEach(cb => {
      if (cb.ativo === false) return;
      const p = pessoas.find(x => x.id === cb.funcionario_id)
        || (ctx.visitantes || []).find(x => x.id === cb.funcionario_id);
      if (!p || !cb.cargo_id) return;
      const de = cb.data_inicio > ctx.inicio ? cb.data_inicio : ctx.inicio;
      const ate = cb.data_fim < ctx.fim ? cb.data_fim : ctx.fim;
      if (de > ate) return;
      // "Nas folgas de quem e coberto" (dentro da unidade): so vale no dia
      // em que a outra nao trabalha. Ferias, afastamento e atestado nao
      // sao folga - o gerador tambem nao amarra esses dias.
      const coberto = (cb.nas_folgas && cb.coberto_id) ? pessoaPorId[cb.coberto_id] : null;
      if (cb.nas_folgas && cb.coberto_id && !coberto) return;
      listaDeDatas(de, ate).forEach(iso => {
        if (cb.dias_semana && cb.dias_semana.length
            && cb.dias_semana.indexOf(diaSemana(iso)) < 0) return;
        if (coberto) {
          if (afastadoEm(coberto, iso) || trabalhaEm(coberto.id, iso)) return;
          const cod = codigoEm(p.id, iso);
          // no dia de horario especial vale o turno do dia, nao o da cobertura
          const turnoOk = !cb.turno || cod === cb.turno
            || especialDe[iso] !== undefined || cod === baseFechaCedo[iso];
          const certo = trabalhaEm(p.id, iso) && turnoOk;
          if (!certo) {
            avisar(17, 'aviso', p, iso,
              `${dataBR(iso)}: devia cobrir a folga de ${coberto.nome}`
              + (cb.turno ? ` no turno ${cb.turno}` : '') + ` e esta com ${cod || 'nada'}.`);
          }
          // no MESMO cargo ela ja conta como dona: so o aviso acima
          if (p.cargo_id === cb.cargo_id) return;
        }
        cobrePara[p.id + '|' + iso] = { cargo_id: cb.cargo_id, turno: cb.turno || null };
        // hist: o dia e do cargo anterior dela (mudanca de cargo com
        // data) - nao e cobertura, a tela mostra sem "de Caixa"
        posto[p.id + '|' + iso] = { cargo_id: cb.cargo_id, rotulo: null, sai: true,
                                    hist: !!cb.historico };
        (quemCobre[cb.cargo_id + '|' + iso] = quemCobre[cb.cargo_id + '|' + iso] || [])
          .push({ pessoa: p, turno: cb.turno || null });
      });
    });

    // ---- regra 17: cobertura em outra unidade marcada como "sempre" ----
    // No dia em que quem ela cobre folga la, ela tem de estar com o codigo
    // da outra unidade. "Quando der" nao avisa aqui: o que faltar aparece
    // como diaria na outra unidade.
    (ctx.saidas || []).forEach(sd => {
      if (!sd.sempre) return;
      const p = pessoas.find(x => x.id === sd.pessoa_id);
      if (!p) return;
      (sd.dias || []).forEach(iso => {
        if (iso < ctx.inicio || iso > ctx.fim) return;
        const cod = codigoEm(p.id, iso);
        if (cod === sd.cod) return;
        avisar(17, 'aviso', p, iso,
          `${dataBR(iso)}: devia cobrir ${sd.coberto || 'a folga'} na outra unidade`
          + ` (codigo ${sd.cod}) e esta com ${cod || 'nada'}.`);
      });
    });

    // quais turnos atendem uma exigencia
    const aceitaDe = (c) => (cod) => {
      const t = turnoPor[cod];
      if (!t || !t.trabalha) return false;
      if (t.outra_unidade_id) return false;     // esta trabalhando na outra unidade
      return (c.turnos && c.turnos.length) ? c.turnos.includes(cod) : true;
    };

    // Turno de pessoa nomeada (C, D, L) existe para UMA coisa: ser a
    // porta pela qual o substituto entra. Se a exigencia aceita um
    // deles, e so por ele que se cobre - o turno comum da lista
    // (o I da cozinheira chefe) e do DONO do posto.
    // Sem isto a porta nao tranca: liberar o I para as auxiliares da
    // noite, por causa do intermediario da sexta, deixava qualquer uma
    // delas assumir a chefia da cozinha, que e o contrario do que o
    // nome "cobertura da chefe" promete.
    const portaDoSubstituto = (c) => {
      const lista = (c.turnos || []).filter(cod => (turnoPor[cod] || {}).especial);
      if (!lista.length) return null;
      return new Set(lista);
    };
    const aceitaSubDe = (c) => {
      const porta = portaDoSubstituto(c);
      const aceita = aceitaDe(c);
      return porta ? ((cod) => aceita(cod) && porta.has(cod)) : aceita;
    };

    datas.forEach(iso => {
      // em feriado vale a cobertura do domingo (22/12/2026; igual ao gerador)
      const fer = feriadoEm[iso];
      const ds = fer && fer.tipo !== 'facultativo' ? 0 : diaSemana(iso);
      porDia[iso] = {};
      const espHoje = especialDe[iso];
      const doDia = coberturaDoDia(iso, ds);
      // Em dia de turno unico (25/12, 01/01) a exigencia se cumpre NO
      // TURNO DO DIA, qualquer que fosse o turno dela - igual ao gerador.
      // Antes a tela procurava o chefe de bar e a cozinheira chefe no I,
      // que nao existe nesse dia, e contava 2 diarias que nao existiam.
      // Vale tambem para o dia que fecha cedo (24/12, 31/12): todo mundo
      // fora do Salao entra no turno do dia.
      const umSoDe = (c) => {
        if (espHoje !== undefined) return espHoje;
        return baseFechaCedo[iso];       // o Salao tambem (15/12/2026)
      };
      const aceitaHoje = (c) => { const u = umSoDe(c); return u !== undefined ? ((cod) => cod === u) : aceitaDe(c); };
      // O turno de cobertura nomeada (C, CB) diz QUEM cobre, nao a hora:
      // no dia de horario especial ele tambem vale, no horario do dia.
      // 17/12/2026: a Jessica com C no 31/12 (fecha cedo, todos no M)
      // nao era vista como substituta da chefe e a tela abria diaria.
      const aceitaSubHoje = (c) => {
        const u = umSoDe(c);
        if (u === undefined) return aceitaSubDe(c);
        const porta = portaDoSubstituto(c);
        return (cod) => cod === u || !!(porta && porta.has(cod));
      };

      // ---- pre-passo: quem do "quem mais pode cobrir" sai do posto hoje
      // O gerador desconta a pessoa do cargo dela (emprestado). Aqui tem
      // que ser igual, senao a tela mostra ela nos dois lugares e esconde
      // uma diaria que o gerador nao resolveu. Com "acumula" marcado ela
      // responde pelo posto SEM sair do dela, e nao entra nesta conta.
      const chaveEx = (c) => c.cargo_id + '|' + c.rotulo;

      // Quem pode cobrir uma exigencia: as pessoas dos cargos marcados em
      // cargos_extra e, quando o cadastro nomeia gente em extra_pessoas,
      // so essas. Lista vazia = todo mundo do cargo, que era o unico jeito
      // antes deste campo existir. Serve para dizer "na Supervisao quem
      // socorre e a Andreia", sem liberar a Recepcao inteira.
      const soEstes = (c) => {
        const l = c && c.extra_pessoas;
        return (l && l.length) ? new Set(l) : null;
      };

      const destino = {};            // pessoaId -> chave da exigencia que ela cobre

      // Ela faz falta no posto dela hoje? Se sair, a exigencia do cargo
      // dela (no turno em que ela esta) fica abaixo do minimo e a troca so
      // muda o buraco de lugar. Ai ela NAO sai de um posto que doi mais
      // ("Quanto doi faltar alguem aqui", peso_diaria) - o buraco fica no
      // de baixo, igual ao gerador. Empate segue como antes: ela cobre.
      // 16/12/2026: a Giselle, supervisora do P10, trabalhando num domingo
      // em que a Jessica folga - a diaria e da Atendente, nao da Supervisao.
      const pesoDe = (cid) => Math.max(1, Number((cargoPor[cid] || {}).peso_diaria) || 1);
      const fazFaltaNoDela = (p, origem) => doDia.some(o => {
        if (o.cargo_id !== origem) return false;
        const ac = aceitaHoje(o);
        const cod = codigoEm(p.id, iso);
        if (!ac(cod)) return false;
        const ficam = (genteDoCargo[origem] || [])
          .filter(q => q.id !== p.id && !cobrePara[q.id + '|' + iso] && !destino[q.id])
          .filter(q => ac(codigoEm(q.id, iso))).length
          + (quemCobre[origem + '|' + iso] || []).filter(x => {
            const c2 = codigoEm(x.pessoa.id, iso);
            return ac(c2) && (!x.turno || x.turno === c2);
          }).length;
        return ficam < (o.minimo || 0);
      });

      doDia.forEach(c => {
        if (!c.cargos_extra || !c.cargos_extra.length) return;
        if (c.extra_acumula) return;
        const aceita = aceitaHoje(c);
        const donos = (genteDoCargo[c.cargo_id] || [])
          .filter(p => !cobrePara[p.id + '|' + iso]);
        const disponiveis = donos.filter(p => aceita(codigoEm(p.id, iso))).length;
        let vagas = c.extra_so_na_folga === false
          ? (c.minimo || 0)
          : Math.max(0, (c.minimo || 0) - disponiveis);
        if (vagas <= 0) return;
        const so = soEstes(c);
        const aceitaSub = aceitaSubHoje(c);
        c.cargos_extra.forEach(origem => {
          (genteDoCargo[origem] || []).forEach(p => {
            if (vagas <= 0) return;
            if (so && !so.has(p.id)) return;
            if (cobrePara[p.id + '|' + iso]) return;
            if (destino[p.id]) return;            // um posto por dia, so
            if (!aceitaSub(codigoEm(p.id, iso))) return;
            if (pesoDe(origem) > pesoDe(c.cargo_id) && fazFaltaNoDela(p, origem)) return;
            destino[p.id] = chaveEx(c);
            posto[p.id + '|' + iso] = { cargo_id: c.cargo_id, rotulo: c.rotulo, sai: true };
            vagas--;
          });
        });
      });

      doDia.forEach(c => {
        const aceita = aceitaHoje(c);

        // quem e do cargo e NAO saiu para cobrir outro cargo hoje
        const donos = (genteDoCargo[c.cargo_id] || [])
          .filter(p => !cobrePara[p.id + '|' + iso])
          .filter(p => !destino[p.id]);
        let noTurno = donos.filter(p => aceita(codigoEm(p.id, iso))).length;

        // mais quem veio de fora cobrir este cargo hoje
        (quemCobre[c.cargo_id + '|' + iso] || []).forEach(x => {
          const cod = codigoEm(x.pessoa.id, iso);
          if (!aceita(cod)) return;
          if (x.turno && x.turno !== cod) return;    // cobertura presa a um turno
          noTurno++;
        });

        // quantos do cargo dono atendem ESTA exigencia hoje. So entra
        // substituto na vaga que ficou vazia. Conta por turno da
        // exigencia, nao pelo cargo inteiro: num cargo partido em manha
        // e noite, quem esta na noite nao tapa o buraco da manha.
        const disponiveis = donos.filter(p => aceita(codigoEm(p.id, iso))).length;

        let doExtra = 0;
        if (c.cargos_extra && c.cargos_extra.length) {
          if (c.extra_acumula) {
            // acumula: responde pelo posto e continua contando no dela
            const vagas = c.extra_so_na_folga === false
              ? c.minimo
              : Math.max(0, c.minimo - disponiveis);
            const so = soEstes(c);
            const aceitaSub = aceitaSubHoje(c);
            const candidatos = c.cargos_extra
              .flatMap(id => genteDoCargo[id] || [])
              .filter(p => !so || so.has(p.id))
              .filter(p => !cobrePara[p.id + '|' + iso])
              .filter(p => !destino[p.id])
              .filter(p => aceitaSub(codigoEm(p.id, iso)));
            doExtra = Math.min(vagas, candidatos.length);
            // guarda QUEM acumulou, para a tela poder dizer onde ela esta
            candidatos.slice(0, doExtra).forEach(p => {
              if (posto[p.id + '|' + iso]) return;
              posto[p.id + '|' + iso] = { cargo_id: c.cargo_id, rotulo: c.rotulo, sai: false };
            });
          } else {
            // sai do posto: ja decidido no pre-passo, pessoa por pessoa
            const meu = chaveEx(c);
            doExtra = Object.keys(destino).filter(pid => destino[pid] === meu).length;
          }
        }

        const tem = noTurno + doExtra;
        const falta = Math.max(0, (c.minimo || 0) - tem);

        const teto = (c.maximo === null || c.maximo === undefined || c.maximo === '')
          ? null : Math.max(Number(c.maximo), c.minimo || 0);
        const sobra = teto === null ? 0 : Math.max(0, tem - teto);

        // IDEAL: alvo acima do minimo. Ficar entre o minimo e o ideal
        // NAO e diaria - e so aviso. Diaria so abaixo do minimo.
        const ideal = (c.ideal === null || c.ideal === undefined || c.ideal === '')
          ? null : Math.max(Number(c.ideal), c.minimo || 0);
        const abaixoDoIdeal = (ideal === null || falta) ? 0 : Math.max(0, ideal - tem);

        porDia[iso][c.cargo_id] = porDia[iso][c.cargo_id] || {};
        porDia[iso][c.cargo_id][c.rotulo] = {
          minimo: c.minimo, tem, falta, turnos: c.turnos, maximo: teto, sobra,
          ideal, abaixoDoIdeal,
          // dia de horario especial: a exigencia se cumpre no turno do dia
          // e e nele que a diaria entra (o I da chefia de bar vira N no 25/12).
          // So para mostrar: a conta continua usando `turnos`.
          turnoDoDia: umSoDe(c),
        };
        if (abaixoDoIdeal) {
          avisar(8, 'aviso', null, iso,
            `${dataBR(iso)}: ${(cargoPor[c.cargo_id] || {}).nome || '?'}`
            + ` - ${c.rotulo} tem ${tem}, o ideal e ${ideal} (minimo ${c.minimo}).`
            + ' Fecha o dia, mas aperta.');
        }
        if (sobra) {
          avisar(8, 'aviso', null, iso,
            `${dataBR(iso)}: ${(cargoPor[c.cargo_id] || {}).nome || '?'}`
            + ` - ${c.rotulo} tem ${tem} e o teto do dia e ${teto}.`);
        }

      });

      // Uma diarista contratada para um turno e a MESMA pessoa que
      // conta no total do dia. Sem este desconto a tela cobrava duas
      // diarias por um buraco so - uma na "Turma A" e outra no "Total
      // do dia" - quando chamar uma pessoa fecha as duas linhas.
      // So desconta a exigencia que diz o turno: a do total nao diz em
      // que horario a diarista entra, entao ela nao tapa a da Turma A.
      Object.keys(porDia[iso]).forEach(cid => {
        const rots = porDia[iso][cid];
        const nomes = Object.keys(rots);
        const desconto = {};
        nomes.forEach(nome => {
          const aceita = aceitaDe({ turnos: rots[nome].turnos });
          desconto[nome] = nomes.reduce((soma, outro) => {
            if (outro === nome) return soma;
            const o = rots[outro];
            if (!o.turnos || !o.turnos.length) return soma;
            if (!o.turnos.every(cod => aceita(cod))) return soma;
            return soma + o.falta;
          }, 0);
        });
        nomes.forEach(nome => {
          const r = rots[nome];
          r.falta = Math.max(0, r.falta - desconto[nome]);
          // dispensada a mao neste dia: sai da conta de diarias, mas
          // fica guardada para a tela mostrar que foi decisao de
          // alguem, e quem foi
          const disp = dispensaDe(iso, cid, nome);
          if (disp && r.falta) {
            r.dispensadas = Math.min(Number(disp.quantidade) || 0, r.falta);
            r.dispensa = disp;
            r.falta -= r.dispensadas;
          }
          if (!r.falta) return;
          diarias.push({
            data: iso, cargo_id: cid,
            cargo: (cargoPor[cid] || {}).nome || '?',
            rotulo: nome, turnos: r.turnoDoDia !== undefined ? [r.turnoDoDia] : r.turnos,
            faltam: r.falta,
          });
        });
      });
    });

    // =============================================================
    // regra 16: carga pesada - quem carrega mesa no turno
    // -------------------------------------------------------------
    // A conta e do SETOR, somando os cargos: cada turma do Salao precisa
    // de 2 pessoas marcadas como "pode carregar mesa", venham elas dos
    // garcons ou dos cumins - 2 na abertura e 2 no fechamento, nao 4 em
    // uma turma so. Nao vira diaria: diarista nao resolve carga pesada,
    // entao e aviso na tela, dizendo o dia e a turma, para quem monta
    // decidir. Em dia de turno unico as duas exigencias somam.
    // =============================================================
    (ctx.setores || []).forEach(sx => {
      const mn = Number(sx.carrega_minimo || 0) || 0;
      const codsBase = (sx.carrega_turnos || []).filter(c => turnoPor[c]);
      if (mn <= 0 || !codsBase.length) return;
      const gente = (ctx.pessoas || []).filter(p => {
        if (!p.carrega_mesa) return false;
        const cg = cargoPor[p.cargo_id];
        return !!(cg && cg.setor_id === sx.id);
      });
      datas.forEach(iso => {
        // dia de um turno so (24, 25, 31/12 e 01/01): nao existe turma,
        // as duas exigencias somam no turno do dia - o Salao tambem,
        // desde 15/12/2026 (igual ao gerador)
        const umSo = especialDe[iso] !== undefined ? especialDe[iso]
          : (baseFechaCedo[iso] !== undefined ? baseFechaCedo[iso] : undefined);
        const exige = (umSo !== undefined)
          ? [{ cods: [umSo], mn: mn * codsBase.length }]
          : codsBase.map(cod => ({ cods: [cod], mn: mn }));
        exige.forEach(ex => {
          const tem = gente.filter(p => ex.cods.indexOf(codigoEm(p.id, iso)) >= 0).length;
          if (tem >= ex.mn) return;
          const quais = ex.cods.map(c => (turnoPor[c] || {}).nome || c).join(' / ');
          avisar(16, 'aviso', null, iso,
            `${dataBR(iso)}: ${sx.nome} / ${quais}: ${tem} de ${ex.mn} que carregam mesa.`);
        });
      });
    });

    // =============================================================
    // regra 13: em feriado a cobertura tem de estar completa
    // -------------------------------------------------------------
    // Feriado e dia cheio. Se sobrou buraco justo ali, o aviso aparece
    // destacado para o supervisor remanejar antes de chamar diaria.
    // =============================================================
    datas.forEach(iso => {
      const f = feriadoEm[iso];
      if (!f || f.tipo === 'facultativo') return;
      const doDia = diarias.filter(x => x.data === iso);
      const falta = doDia.reduce((a, x) => a + x.faltam, 0);
      if (!falta) return;
      // diz QUAIS cargos: sem isso o numero nao se confere
      const lista = doDia.map(x => `${x.cargo}${x.rotulo ? ' (' + x.rotulo + ')' : ''} ${x.faltam}`).join(', ');
      avisar(13, 'aviso', null, iso,
        `${dataBR(iso)} (${f.nome || 'feriado'}): faltam ${falta} pessoa(s) - ${lista}.`
        + ' A conta usa a cobertura do domingo, no turno do dia.'
        + ' Em feriado a casa enche - tente remanejar folga antes de chamar diaria.');
    });

    // =============================================================
    // regra 13b: cada grupo de fim de ano cobre todos os cargos
    // -------------------------------------------------------------
    // No dia de festa, cargo que fica com NINGUEM (nem o titular nem
    // quem cobre) e erro: e o caso da cozinha sem chefe em 31/12 e 01/01
    // quando a Zenilda e a Jessica caiam no mesmo grupo.
    // =============================================================
    Object.keys(origemDoDia).forEach(iso => {
      if (iso < ctx.inicio || iso > ctx.fim) return;
      const vistos = {};
      Object.keys(porDia[iso] || {}).forEach(cid => {
        const rots = porDia[iso][cid];
        const pede = Object.keys(rots).reduce((a, r) => a + (rots[r].minimo || 0), 0);
        const tem = Object.keys(rots).reduce((a, r) => a + (rots[r].tem || 0), 0);
        if (!pede || tem || vistos[cid]) return;
        if (!(genteDoCargo[cid] || []).length) return;     // cargo sem ninguem: e quadro, nao grupo
        vistos[cid] = true;
        avisar(13, 'erro', null, iso,
          `${dataBR(iso)}: ${(cargoPor[cid] || {}).nome || '?'} sem ninguem do grupo deste dia.`
          + ' Confira o "Grupo de fim de ano" na ficha de quem cobre o cargo.');
      });
    });

    // =============================================================
    // contadores por dia e por turno, para o rodape da grade
    // =============================================================
    const contadores = {};
    datas.forEach(iso => {
      const linha = {};
      pessoas.forEach(p => {
        const cod = codigoEm(p.id, iso);
        if (!cod) return;
        linha[cod] = (linha[cod] || 0) + 1;
      });
      contadores[iso] = linha;
    });

    const porPessoa = {};
    problemas.forEach(pb => {
      if (!pb.pessoa_id) return;
      (porPessoa[pb.pessoa_id] = porPessoa[pb.pessoa_id] || []).push(pb);
    });

    return {
      problemas,
      erros: problemas.filter(p => p.nivel === 'erro'),
      avisos: problemas.filter(p => p.nivel === 'aviso'),
      porPessoa, porDia, contadores, diarias, posto, acordos,
      feriados: feriadoEm,
    };
  }

  // Meses civis cujos domingos cabem todos dentro do periodo.
  function mesesInteiros(ini, fim) {
    const porMes = {};
    listaDeDatas(ini, fim).forEach(iso => {
      if (diaSemana(iso) !== 0) return;
      (porMes[iso.slice(0, 7)] = porMes[iso.slice(0, 7)] || []).push(iso);
    });
    return Object.keys(porMes).map(ym => {
      const [a, m] = ym.split('-').map(Number);
      const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
      const todos = [];
      for (let d = 1; d <= ultimo; d++) {
        const iso = `${ym}-${String(d).padStart(2, '0')}`;
        if (diaSemana(iso) === 0) todos.push(iso);
      }
      return { rotulo: `${String(m).padStart(2, '0')}/${a}`, domingos: porMes[ym], completo: todos.length === porMes[ym].length };
    }).filter(x => x.completo);
  }

  // Os meses civis cujo ULTIMO domingo cai entre ini e fim, cada um com
  // TODOS os domingos dele (os de antes de ini vem da escala anterior).
  function mesesQueFecham(ini, fim) {
    const out = [];
    listaDeDatas(ini, fim).forEach(iso => {
      if (diaSemana(iso) !== 0) return;
      const prox = maisDias(iso, 7);
      if (prox.slice(0, 7) === iso.slice(0, 7)) return;      // nao e o ultimo do mes
      const ym = iso.slice(0, 7);
      const doms = [];
      for (let d = iso; d.slice(0, 7) === ym; d = maisDias(d, -7)) doms.unshift(d);
      const [a, m] = ym.split('-');
      out.push({ rotulo: `${m}/${a}`, domingos: doms });
    });
    return out;
  }

  // --- ferias e afastamento -------------------------------------------
  // Ferias quase nunca pegam a escala inteira. Com `ferias_inicio` e
  // `ferias_fim` preenchidos a pessoa continua na escala e so sai nos dias
  // do periodo, marcada com FE (ferias) ou AT (afastado). Sem as datas o
  // status vale do primeiro ao ultimo dia, que era o jeito antigo.
  function afastadoEm(p, iso) {
    if (!p) return null;
    // fora do contrato temporario: ainda nao entrou ou ja saiu
    if (foraDoContrato(p, iso)) return 'SC';
    const cod = periodoEm(p, iso);
    // Atestado (21/12/2026): periodo proprio, separado das ferias - a
    // Marcia tinha ferias marcadas para janeiro e pegou 15 dias de
    // atestado antes, e a ficha so guardava um periodo. Vale com
    // qualquer situacao; AF (INSS/Outros) e FE (ferias) mandam mais.
    if (cod) return cod;
    return emAtestado(p, iso) ? 'AT' : null;
  }
  // --- cobertura com data de inicio (21/12/2026) ----------------------
  // Cada linha de escala_cobertura tem `valido_de`. Num cargo, as linhas
  // com a mesma data formam um jogo; num dia vale o jogo de data mais
  // recente que ja comecou, e so ele (o jogo velho para de valer
  // inteiro, nao linha a linha). Sem a coluna, tudo vale sempre.
  // Devolve vale(c, iso).
  function coberturaVale(lista) {
    const porCargo = {};
    (lista || []).forEach(c => {
      (porCargo[c.cargo_id] = porCargo[c.cargo_id] || new Set()).add(c.valido_de || '');
    });
    const ord = {};
    Object.keys(porCargo).forEach(k => { ord[k] = [...porCargo[k]].sort(); });
    return (c, iso) => {
      const vs = ord[c.cargo_id];
      if (!vs || vs.length < 2) return true;    // um jogo so: vale sempre
      let ef = null;
      for (const v of vs) { if (v <= iso) ef = v; else break; }
      if (ef === null) ef = vs[0];              // antes de todas: o mais antigo
      return (c.valido_de || '') === ef;
    };
  }

  // --- contrato temporario (22/12/2026) --------------------------------
  // Temporario cobre ferias e atestado por um tempo certo (Andreina,
  // Iury, Adrislene). Na ficha: contrato_inicio e contrato_fim. Antes do
  // inicio e depois do fim a pessoa nao e da casa: o dia vira SC (sem
  // contrato), como ferias - nao trabalha, nao e folga e nao se cobra a
  // semana. Contrato que nao toca a janela tira a pessoa da escala.
  // Renovou: e so mudar a data final.
  // Aviso previo (28/12/2026): mesma ideia do lado do fim. A ficha guarda
  // a situacao "aviso" e o ultimo dia trabalhado (data_desligamento); do
  // dia seguinte em diante ela ja nao e da casa e o dia vira SC tambem.
  // Ninguem precisa voltar na ficha para trocar para Desligado.
  function desligadaEm(p, iso) {
    return !!(p && p.status === 'aviso' && p.data_desligamento && iso > p.data_desligamento);
  }
  function foraDoContrato(p, iso) {
    if (desligadaEm(p, iso)) return true;
    if (!p || p.tipo_contrato !== 'temporario') return false;
    return !!((p.contrato_inicio && iso < p.contrato_inicio) || (p.contrato_fim && iso > p.contrato_fim));
  }

  function emAtestado(p, iso) {
    const ai = p && p.atestado_inicio, af = p && p.atestado_fim;
    return !!(ai && af && iso >= ai && iso <= af);
  }
  function periodoEm(p, iso) {
    if (p.status !== 'ferias' && p.status !== 'afastado') return null;
    // Afastamento pelo INSS: codigo proprio (AF - o AT e atestado) e
    // sem data de volta. Vale da data de inicio (se houver) em diante.
    if (ehAfastINSS(p)) return (p.ferias_inicio && iso < p.ferias_inicio) ? null : 'AF';
    const ini = p.ferias_inicio, fim = p.ferias_fim;
    if (!ini || !fim) return p.status === 'afastado' ? 'AT' : 'FE';   // sem data: sempre
    if (iso < ini || iso > fim) return null;
    return p.status === 'afastado' ? 'AT' : 'FE';
  }

  // --- grupo de fim de ano ----------------------------------------------
  // Quem trabalha no Natal (24 e 25/12) e quem trabalha no Ano Novo (31/12
  // e 01/01) sai do turno de cada um: jantar no Natal, manha no Ano Novo.
  // O campo `grupo_festa` da ficha passa por cima disso para quem cobre
  // alguem: a Jessica cobre a Zenilda, entao as duas nunca ficam no mesmo
  // grupo. true = o dia e dela; false = nao e; null = vale o turno.
  function grupoFestaEm(p, iso) {
    if (!p || !p.grupo_festa) return null;
    const md = String(iso).slice(5);
    const par = (md === '12-24' || md === '12-25') ? 'natal'
      : (md === '12-31' || md === '01-01') ? 'ano_novo' : null;
    if (!par) return null;
    return p.grupo_festa === par;
  }

  // --- folgas fixas em rodizio -----------------------------------------
  // O estoque nao escolhe folga: e um rodizio fixo de duas semanas. Na
  // semana de 13/12/2026 o Ricardo folga dom+qui e o Anderson qua+sab; na
  // seguinte inverte, e assim sempre. Na ficha:
  //   folgas_rodizio = { inicio: '2026-12-13', semanas: [[0,4],[3,6]] }
  // (0 = domingo ... 6 = sabado). Devolve true se o dia e folga do
  // rodizio, false se nao e, null se a pessoa nao tem rodizio.
  function folgaDoRodizio(p, iso) {
    let r = p && p.folgas_rodizio;
    if (typeof r === 'string') { try { r = JSON.parse(r); } catch (e) { r = null; } }
    if (!r || !r.inicio || !Array.isArray(r.semanas) || !r.semanas.length) return null;
    const dom = emDias(iso) - diaSemana(iso);
    const base = emDias(r.inicio) - diaSemana(r.inicio);
    const n = r.semanas.length;
    const k = ((Math.floor((dom - base) / 7) % n) + n) % n;
    return (r.semanas[k] || []).indexOf(diaSemana(iso)) >= 0;
  }

  // true so quando a pessoa esta fora do comeco ao fim da escala.
  // Afastamento sem data de volta: INSS ou "Outros" (17/12/2026 - quem
  // saiu e entrou na justica, por exemplo). Os dois seguem o mesmo rito:
  // AF na escala, fora da equipe, sem data final.
  function ehAfastINSS(p) {
    return !!(p && p.status === 'afastado'
      && (p.afastamento_tipo === 'inss' || p.afastamento_tipo === 'outros'));
  }

  function foraDoPeriodoTodo(p, ini, fim) {
    if (!p) return false;
    // aviso previo: o ultimo dia trabalhado ficou antes desta janela
    if (p.status === 'aviso' && p.data_desligamento && p.data_desligamento < ini) return true;
    if (p.tipo_contrato === 'temporario'
        && ((p.contrato_fim && p.contrato_fim < ini) || (p.contrato_inicio && p.contrato_inicio > fim))) return true;
    if (p.status !== 'ferias' && p.status !== 'afastado') return false;
    if (ehAfastINSS(p)) return !p.ferias_inicio || p.ferias_inicio <= ini;
    if (!p.ferias_inicio || !p.ferias_fim) return true;
    return p.ferias_inicio <= ini && p.ferias_fim >= fim;
  }

  // Todos os domingos cuja semana inteira (dom..sab) cabe no periodo.
  function semanasInteiras(ini, fim) {
    const out = [];
    let n = emDias(ini);
    while (diaSemana(deDias(n)) !== 0) n++;       // anda ate o primeiro domingo
    for (; n + 6 <= emDias(fim); n += 7) out.push(deDias(n));
    return out;
  }

  return {
    validar, semanasInteiras, mesesInteiros, mesesQueFecham,
    emDias, deDias, maisDias, diaSemana, listaDeDatas, dataBR,
    hhmmEmMin, inicioMin, fimMin, jornadaMin,
    minutosNoturnos, jornadaComNoturnaMin, tetoSemanalMin, emHoras,
    NOMES_DIA, LIMITE_11H, LIMITE_35H, MAX_SEGUIDOS,
    CONCEDIDAS, ehConcedida,
    FOLGAS, ehFolga, tetoDomingos, domingosDoMes, mesesTocados,
    EH_ATE4, ritmoDe, nomeEscala,
    folgaFixaVale, podeFolgarDomingo,
    revezamentoDe, revezamentoPorPessoa, revezaTrabalha, EH_12X36, tipoEscalaDe,
    cargoEm, noCargoAnterior,
    afastadoEm, emAtestado, foraDoContrato, desligadaEm, coberturaVale, foraDoPeriodoTodo, ehAfastINSS, grupoFestaEm, folgaDoRodizio,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Regras;
