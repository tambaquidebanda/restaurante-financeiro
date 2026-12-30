/* ===================================================================
   GERADOR AUTOMATICO DA ESCALA - Tambaqui de Banda

   Monta a escala do mes resolvendo um problema de programacao inteira
   (MILP) com o HiGHS rodando no proprio navegador (WebAssembly, vindo
   do CDN). Um SETOR por vez: cada setor e um problema pequeno e
   independente, entao da para mostrar progresso e um setor nao
   atrapalha o outro.

   Por que setor, e nao cargo: o substituto (cargos_extra) atravessa
   cargos dentro do mesmo setor - o Aux. bar cobre o Chefe de Bar, o
   Assistente de Estoque cobre o Auxiliar. O setor e a menor peca que
   fecha sozinha.

   As regras aqui sao as MESMAS de escala-regras.js, so que escritas
   como equacoes. Depois de gerar, a grade roda o validador de verdade
   em cima do resultado - se os dois discordarem, quem manda e o
   validador.

   Nao mexe na tela e nao fala com o Supabase (a nao ser para baixar o
   resolvedor): entra contexto, sai escala. E isso que permite testar
   o modelo sem banco e sem login.
   =================================================================== */

const Gerador = (function () {
  'use strict';

  const CDN = 'https://cdn.jsdelivr.net/npm/highs@1.0.0/build/';

  // quantos degraus de preco a troca de turno tem antes de estabilizar
  const DEGRAUS_TROCA = 6;

  // Pesos do objetivo. A diaria e cara de proposito: o gerador so
  // aceita um buraco quando nao existe gente para tapar.
  const PESO = {
    ideal: 150,        // ficar abaixo do ideal (acima do minimo): nao e diaria
    quartoDia: 30,     // rodizio de quem faz o 4o dia na escala "ate4"
    diaria: 1000,     // faltou alguem para a cobertura minima
    diaria2: 10000,   // o SEGUNDO buraco do mesmo cargo no mesmo dia:
                      // melhor um setor com um furo do que um setor vazio
    empilha: 200,     // furo empilhado no MESMO turno do MESMO dia: o 2o
                      // custa 200, o 3o em diante 400. Quando falta gente
                      // todo dia, a diaria vira conta fixa (o total nao
                      // muda) e o gerador juntava as folgas da equipe:
                      // 19 e 20/01/2027 o jantar da cozinha ficou sem
                      // ninguem da casa (4 diarias num dia, zero no
                      // outro). Isto espalha o furo entre os dias. Abaixo
                      // do descanso de 11h (700) e da diaria (1000):
                      // nao abre diaria nem tira descanso para espalhar.
    // (o teto de gente no dia deixou de ser peso em 09/12/2026 -
    //  virou restricao, veja 'teto' mais abaixo e na lista do CEDE)
    separada: 12,     // 5x2 com as duas folgas separadas
    junto: 25,        // destoou do dia de folga do seu grupo
    troca: 4,         // trabalhou fora do turno de costume
    domingo: 2,       // teto de domingos trabalhados (reparte entre todos)
    sabado: 20,       // folga no sabado fora do Salao: so quando precisa.
                      // Acima de folga separada (12): melhor separar as
                      // folgas no meio da semana do que folgar sabado.
                      // Abaixo do grupo (25).
    repeteFolga: 6,   // caiu no mesmo dia de folga que na semana passada.
                      // Menor que folga separada (12) e que o grupo (25):
                      // so desempata, nao vira o jogo.
    fimDeSemana: 2000, // GARCOM ou CUMIM folgou dois sabados seguidos, ou dois
                      // domingos seguidos, na EMENDA com a semana que ja
                      // estava gravada. Dentro da escala que se gera a
                      // regra e restricao ('fim-de-semana', no CEDE) -
                      // veja o bloco "revezar o dia da folga".
                      // Era 40 e o Breno folgou 20 e 27/12. Acima da diaria
                      // (1000): vale como obrigatoria. Na emenda um dos dias
                      // e constante, entao o termo e linear e o resolvedor
                      // nao se perde (Salao jan/2027: 29 diarias, 0 repete).
                      // NAO virar restricao (com ela: 2584 diarias, perdido)
                      // e NAO pesar o par DENTRO da janela (90 ou 200 ali:
                      // 35 diarias, sem melhora em 180s - 21/12/2026).

    // ---- regra 13: feriados ----
    feriado: 2500,    // buraco em dia de feriado. Em feriado a casa
                      // enche: faltar alguem ali doi muito mais do que
                      // faltar num dia comum, entao o gerador tira a
                      // folga do feriado antes de abrir o buraco.
    folgaFeriado: 8,  // folgou num feriado tendo outro dia na semana.
    // ---- cobertura em outra unidade, "quando der" ----
    // Abaixo da diaria da casa (1000): a casa da pessoa vem primeiro.
    // O que ela nao cobrir vira diaria na outra unidade.
    foraDaCasa: 600,
                      // Pequeno de proposito: so desempata, nao briga
                      // com folga seguida (12) nem com o grupo (25).
    revezaTurno: 8,   // a 2a vez que a MESMA pessoa sai do turno dela no
                      // periodo; a 3a custa o dobro, e assim por diante.
                      // E o que faz o intermediario da sexta revezar
                      // entre as auxiliares da noite em vez de cair
                      // sempre na primeira da lista. Tira empate, nao
                      // briga com diaria (1000) nem com o grupo (25).
    reveza: 40,       // trabalhou nos DOIS feriados do par, ou folgou
                      // nos dois. O combinado e revezar: quem trabalha
                      // no Natal folga no Ano Novo, e vice-versa.
    // ---------------------------------------------------------------
    // A ordem de prioridade do Salao, combinada em 09/12/2026:
    //   1. minimo e maximo por dia   (restricao, nao peso)
    //   2. descanso de 11h            descanso11  = 700
    //   3. 3 que carregam mesa na A   cargaPesada = 500
    //   4. piso de dias na semana     pisoSemana  = 250
    //   5. equilibrio A/B por pessoa  equilibraAB = 100
    //      (quem carrega mesa: cargaAB = 8, cede ate para as 35h)
    //   6. evitar a hora extra das 35h descanso35 = 15
    // Ordem confirmada pelo Wagner em 09/12/2026.
    // Os numeros so precisam respeitar essa ordem entre si e ficar
    // abaixo da diaria (1000), que e o item 1. O maximo do dia nem
    // peso tem mais: e restricao.
    // ---------------------------------------------------------------
    descanso11: 700,  // emendou um turno que fecha a casa com outro que
                      // abre cedo, deixando menos de 11h. Quase
                      // proibicao: so cede quando a unica saida e
                      // deixar o salao fora do minimo ou do maximo - e
                      // ai o aviso ambar vai para o RH lancar a hora
                      // extra. Fica abaixo da diaria (1000) de
                      // proposito: a cobertura manda nele.
    cargaPesada: 500, // faltou gente que carrega mesa no turno (3 na
                      // Turma A do Salao). Abaixo das 11h e acima do
                      // piso de dias: nao vale emendar 10h de descanso
                      // para arrumar quem levanta a mesa.
    pisoSemana: 250,  // alguem abaixo do piso de dias da semana do
                      // cargo. Acima do equilibrio A/B e abaixo da
                      // carga pesada.
    cargaAB: 8,       // quem carrega mesa pode passar da diferenca de 2
                      // entre A e B: a Turma A precisa dela, entao o
                      // parelho dela cede ate para as 35h (15).
    equilibraAB: 100, // cada dia de diferenca ALEM DE 2 entre quantas
                      // vezes a pessoa entrou no primeiro horario e no
                      // segundo. Abaixo das 11h e acima das 35h.
    descanso35: 15,   // folga unica com menos de 35h em volta. O mais
                      // fraco dos quatro: se evitar isto desequilibrar
                      // A e B alem de 2, aceita a hora extra.
    descansoHora: 100, // FORA do rodizio (a folguista com mais de um
                      // horario): cada HORA que falta nas 11h ou nas 35h.
                      // Por hora, nao por tipo: com os pesos do Salao (700
                      // x 15) o gerador trocava 8h entre jornadas por 32h
                      // em volta da folga - as mesmas 3h de hora extra -
                      // e ainda abria 1 diaria (23/12/2026). 3h = 300:
                      // bem acima de folga separada (12) ou sabado (20),
                      // bem abaixo da diaria (1000).
    parelho: 60,      // cada dia de distancia entre quem mais trabalha e
                      // quem menos trabalha dentro do mesmo cargo. Vale
                      // mais que folga seguida (12) e que o 4o dia (30),
                      // e menos que o ideal da cobertura (150) e que uma
                      // diaria (1000): o modelo nunca deixa a casa mais
                      // vazia so para empatar os dias.
  };

  // ---------------------------------------------------------------
  // montagem do texto LP (formato CPLEX, que o HiGHS le)
  // ---------------------------------------------------------------
  // ---------------------------------------------------------------
  // NOME DE VARIAVEL - a trava que faltou em 09/12/2026
  // -------------------------------------------------------------
  // No formato LP o que separa um termo do outro e o sinal. Um nome
  // com hifen dentro vira conta: "d35_0_-2_B_A" chega no resolvedor
  // como "d35_0_" menos "2_B_A", e ele recusa o modelo INTEIRO com
  // "Unable to read LP model". Um unico nome errado em 5 mil derruba
  // a geracao toda, e a mensagem nao diz qual e.
  //
  // Por isso nenhum nome vai cru para o texto: tudo que nao seja
  // letra, digito ou _ vira _. A troca e sempre a mesma, entao o
  // mesmo nome continua caindo no mesmo lugar em todas as linhas.
  // ---------------------------------------------------------------
  const nomesTrocados = new Set();
  function vn(nome) {
    const n = String(nome);
    if (!/[^A-Za-z0-9_]/.test(n)) return n;
    nomesTrocados.add(n);
    return n.replace(/[^A-Za-z0-9_]/g, '_');
  }

  // conjunto de variaveis que arruma o nome na entrada, como a Linha
  class ConjVar extends Set { add(n) { return super.add(vn(n)); } }

  function Linha() {
    const termos = [], pares = [];
    return {
      add(coef, nomeCru) {
        if (!coef) return;
        const nome = vn(nomeCru);
        const m = Math.abs(coef);
        termos.push((coef > 0 ? '+' : '-') + ' ' + (m === 1 ? '' : m + ' ') + nome);
        pares.push([coef, nome]);
      },
      pares() { return pares; },
      vazia() { return !termos.length; },
      // quebra em varias linhas: leitor de LP nao gosta de linha gigante
      corpo() {
        const out = [];
        for (let i = 0; i < termos.length; i += 8) out.push(termos.slice(i, i + 8).join(' '));
        return out;
      },
    };
  }

  // ---------------------------------------------------------------
  //  ctx = {
  //    pessoas, turnos, cargos, cobertura, feriados, coberturas,
  //                                                 (como no validador)
  //    fixos,   { 'pessoaId|AAAA-MM-DD': 'M' }  tudo que ja esta decidido:
  //             a semana importada, os meses anteriores e os dias que o
  //             usuario ja preencheu e quer manter
  //    inicio, fim                               janela a gerar
  //  }
  // ---------------------------------------------------------------
  // setorId pode ser um setor so ou uma LISTA de setores. Quando uma
  // cobertura do item 10 leva gente de um setor para outro, os dois
  // param de fechar sozinhos e tem de ser resolvidos juntos - quem
  // chama agrupa, aqui so recebe a lista pronta.
  function montar(ctx, setorId) {
    const R = Regras;
    const setorIds = Array.isArray(setorId) ? setorId : [setorId];
    const turnoPor = {};
    (ctx.turnos || []).forEach(t => { turnoPor[t.codigo] = t; });
    // O codigo "trabalho em outra unidade" (P10 no Centro, CT no Parque 10)
    // conta como dia trabalhado, mas nunca cobre posto desta unidade e so
    // existe nos dias da cobertura entre unidades - fica fora da lista geral.
    const trabalhaveis = (ctx.turnos || []).filter(t => t.trabalha && !t.outra_unidade_id);
    // 'pessoaId|iso' -> { cod, sempre }: dia em que a pessoa daqui cobre
    // alguem de outra unidade (folga de quem ela cobre, la)
    const saidaEm = {};
    (ctx.saidas || []).forEach(sd => (sd.dias || []).forEach(iso => {
      saidaEm[sd.pessoa_id + '|' + iso] = sd;
    }));
    // 'cargoId|iso' -> [turno]: quem vem de outra unidade cobrir aqui
    const visitaEm = {};
    (ctx.visitas || []).forEach(v => {
      (visitaEm[v.cargo_id + '|' + v.data] = visitaEm[v.cargo_id + '|' + v.data] || []).push(v.turno);
    });

    const cargos = (ctx.cargos || []).filter(c => setorIds.indexOf(c.setor_id) >= 0);
    const idsCargo = new Set(cargos.map(c => c.id));
    const cargoPor = {};
    cargos.forEach(c => { cargoPor[c.id] = c; });

    const pessoas = (ctx.pessoas || [])
      .filter(p => idsCargo.has(p.cargo_id))
      .filter(p => p.status !== 'desligado' && p.tipo_contrato !== 'diarista');

    // quem e 12x36 - dia sim, dia nao (regra 10b, mais abaixo)
    const revDe = R.revezamentoPorPessoa(ctx.setores, ctx.cargos);

    // Setores em que a turma e FECHADA: todo mundo do mesmo grupo de
    // dias trabalha e folga nos mesmos dias, sem excecao. Fora deles o
    // grupo continua sendo so uma preferencia.
    const setorFechado = {};
    (ctx.setores || []).forEach(s => { if (s.turma_fechada) setorFechado[s.id] = true; });
    const temSetorFechado = Object.keys(setorFechado).length > 0;
    function turmaFechadaDe(p) {
      if (!temSetorFechado || !p) return false;
      const c = cargoPor[p.cargo_id];
      return !!(c && setorFechado[c.setor_id]);
    }

    // Setores em RODIZIO DA HORA DE ENTRADA: a hora de entrada deixa de
    // ser da pessoa e passa a ser do dia. Quem e do setor pode receber
    // qualquer um dos horarios do cargo, e o "Turno de sempre" da ficha
    // nao prende mais ninguem ali.
    //
    // Sem isto nao ha como deixar os dias parelhos no Salao: a entrada
    // das 10:00 pede 2 pessoas por dia e so 4 garcons estavam presos
    // nela, entao esses 4 ficavam no teto toda semana por aritmetica,
    // nao por escolha do modelo.
    //
    // O que NAO muda: a casa continua pedindo gente nos dois horarios
    // todo dia - isso e cobertura, nao e da pessoa.
    const setorRodizio = {};
    (ctx.setores || []).forEach(s => { if (s.rodizio_turno) setorRodizio[s.id] = true; });
    const temRodizio = Object.keys(setorRodizio).length > 0;
    // Folgas emendadas, da ficha: 'obrigatorio' (as duas folgas da
    // semana sempre juntas), 'preferencia' (o normal: juntas se der) ou
    // 'indiferente' (separar nao custa nada).
    const folgaEmendadaDe = (p) => (p && p.folga_emendada) || 'preferencia';
    // Tem folga fixa em rodizio (o estoque)? Entao a semana ja esta decidida.
    const temRodizioFixo = (p) => R.folgaDoRodizio(p, ctx.inicio) !== null;

    function rodiziaTurnoDe(p) {
      if (!temRodizio || !p) return false;
      const c = cargoPor[p.cargo_id];
      return !!(c && setorRodizio[c.setor_id]);
    }

    const datas = R.listaDeDatas(ctx.inicio, ctx.fim);
    const diaIdx = {};
    datas.forEach((iso, d) => { diaIdx[iso] = d; });

    // feriado de verdade; o facultativo e dia normal para a casa
    const ehFeriado = {};
    (ctx.feriados || []).forEach(f => {
      if (f.tipo !== 'facultativo') ehFeriado[f.data] = f;
    });
    const feriadosDentro = datas.filter(iso => ehFeriado[iso]);
    // Em feriado a cobertura de cada cargo e a do DOMINGO, nao a do dia da
    // semana (22/12/2026): a Recepcao pede 0 de segunda a quinta, mas no
    // Tiradentes numa quarta a casa enche como domingo. Mesma conta no
    // conferidor (escala-regras.js).
    const dsCob = (iso) => ehFeriado[iso] ? 0 : R.diaSemana(iso);

    const fixo = (pid, iso) => {
      const k = pid + '|' + iso;
      return (ctx.fixos && k in ctx.fixos) ? ctx.fixos[k] : null;
    };
    const trabalhaFixo = (pid, iso) => {
      const t = turnoPor[fixo(pid, iso)];
      return !!(t && t.trabalha);
    };

    // =============================================================
    // DIAS COM HORARIO ESPECIAL - dois jeitos
    // -------------------------------------------------------------
    // TURNO UNICO (25/12, 01/01): a casa abre so a noite e existe UM
    //   turno, que vale para todo mundo - nem o turno de sempre da
    //   pessoa, nem o fixo, nem os de pessoa nomeada.
    //
    // FECHA MAIS CEDO (24/12, 31/12): a casa abre so o almoco, mas
    //   cada um entra no horario normal dele e todos saem na mesma
    //   hora. Para o modelo e um dia COMUM: mesmos turnos, mesma
    //   cobertura do dia da semana. A unica diferenca esta na hora de
    //   saida, que o descanso de 11h e as 35h tem de usar.
    // =============================================================
    const especialDe = {};
    const fechaCedoDe = {};
    (ctx.especiais || []).forEach(e => {
      if (e.tipo === 'fecha_cedo' || (!e.turno_codigo && e.hora_fim)) {
        if (e.hora_fim) fechaCedoDe[e.data] = String(e.hora_fim).slice(0, 5);
        return;
      }
      const t = turnoPor[e.turno_codigo];
      if (t && t.trabalha) especialDe[e.data] = e.turno_codigo;
    });
    // hora de saida da pessoa NAQUELE dia
    const fimNoDia = (iso, t) => {
      const h = fechaCedoDe[iso];
      const f = R.fimMin(t);
      if (!h || f === null) return f;
      const lim = R.hhmmEmMin(h), i = R.inicioMin(t);
      if (i !== null && i >= lim) return f;
      return Math.min(f, lim);
    };

    // ---------------------------------------------------------------
    // DIA QUE FECHA MAIS CEDO - quem entra que horas
    // -------------------------------------------------------------
    // Em 24/12 e 31/12 a casa abre so o almoco e fecha 17:24.
    //
    // Fora do Salao TODO MUNDO entra no mesmo horario, as 08:00: nao
    // adianta a cozinheira da noite chegar 15:00 num dia que fecha
    // 17:24. Esse turno fica no `turno_codigo` do dia.
    //
    // O Salao e a excecao, porque la nao existe "turno de sempre" para
    // trocar - a hora de entrada rodizia. Cada um entra no horario que
    // caiu para ele (Turma A 10:00, Turma B 12:00) e sai 17:24 junto
    // com o resto da casa. Por isso a excecao olha `rodizio_turno` do
    // setor: setor que rodizia mantem os horarios dele.
    // ---------------------------------------------------------------
    const baseFechaCedo = {};     // data -> turno de quem nao rodizia
    (ctx.especiais || []).forEach(e => {
      if (fechaCedoDe[e.data] && e.turno_codigo) baseFechaCedo[e.data] = e.turno_codigo;
    });
    // hora de ENTRADA naquele dia: em dia que fecha mais cedo todo
    // mundo entra na hora do turno do dia, o Salao tambem (15/12/2026).
    // A turma continua a mesma; muda so a hora, que o descanso usa.
    const inicioNoDia = (iso, t) => {
      const i = R.inicioMin(t);
      const h = fechaCedoDe[iso], b = turnoPor[baseFechaCedo[iso]];
      if (!h || !b || i === null || i >= R.hhmmEmMin(h)) return i;
      const ib = R.inicioMin(b);
      return ib === null ? i : Math.min(i, ib);
    };

    // ---------------------------------------------------------------
    // QUEM TRABALHA NO DIA ESPECIAL, pelo turno de origem
    // -------------------------------------------------------------
    // Nos setores fora do Salao a casa se divide pelo horario de cada
    // um: em 24 e 25 de dezembro trabalha o pessoal da NOITE (e o
    // intermediario, que fecha a casa junto); em 31 e 01 o da MANHA.
    // O dia guarda essa lista em `turnos_origem`.
    //
    // Quem NAO aparece em lista nenhuma fica livre, e o gerador decide
    // - e o caso do Salao, que rodizia a hora de entrada e cujas
    // turmas A e B nao sao manha nem noite.
    const origemDoDia = {};        // data -> Set de turnos de origem
    const origemListada = new Set();
    (ctx.especiais || []).forEach(e => {
      const l = e.turnos_origem;
      if (!l || !l.length) return;
      origemDoDia[e.data] = new Set(l);
      l.forEach(c => origemListada.add(c));
    });
    const temOrigem = Object.keys(origemDoDia).length > 0;

    // Setores que NAO abrem no dia (o estoque e o caixa do delivery
    // so funcionam em 24 e 31), e setores que abrem mesmo que o turno
    // de sempre da gente deles nao seja o do dia.
    const foraNoDia = {}, abreNoDiaSetor = {};
    (ctx.especiais || []).forEach(e => {
      if ((e.setores_fora || []).length) foraNoDia[e.data] = new Set(e.setores_fora);
      if ((e.setores_abrem || []).length) abreNoDiaSetor[e.data] = new Set(e.setores_abrem);
    });
    const setorDaPessoa = (p) => {
      const c = cargoPor[p && p.cargo_id];
      return c ? c.setor_id : null;
    };
    const setorForaNoDia = (cargoId, iso) => {
      const fora = foraNoDia[iso];
      if (!fora) return false;
      const c = cargoPor[cargoId];
      return !!(c && fora.has(c.setor_id));
    };

    // true quando o dia NAO e dela
    function foraPelaOrigem(p, iso) {
      const st = setorDaPessoa(p);
      const fora = foraNoDia[iso];
      if (fora && st && fora.has(st)) return true;        // setor fechado hoje
      if (!temOrigem) return false;
      const abre = abreNoDiaSetor[iso];
      if (abre && st && abre.has(st)) return false;       // o setor todo abre
      // Dia SEM lista nao restringe ninguem: a lista so diz quem
      // trabalha nos dias de festa, nao quem trabalha na vida.
      const aqui = origemDoDia[iso];
      if (!aqui) return false;
      // grupo de fim de ano escolhido na ficha vence o turno
      const g = R.grupoFestaEm(p, iso);
      if (g !== null) return !g;
      const meu = p && p.turno_padrao;
      if (!meu || !origemListada.has(meu)) return false;   // livre
      return !aqui.has(meu);
    }

    // Dia de festa nao e escolha: "todo turno do jantar trabalha 24 e
    // 25, e todo turno da manha 31 e 01". Quem o dia convoca, trabalha
    // - a nao ser que esteja de ferias ou atestado, que `fixo` ja
    // resolve antes. Quem fica LIVRE (sem turno em lista nenhuma, como
    // o Salao) nao e convocado: ali o gerador e que decide.
    function convocadaNoDia(p, iso) {
      if (!temOrigem || !origemDoDia[iso]) return false;
      if (foraPelaOrigem(p, iso)) return false;
      const st = setorDaPessoa(p);
      const abre = abreNoDiaSetor[iso];
      if (abre && st && abre.has(st)) return true;
      if (R.grupoFestaEm(p, iso) === true) return true;
      const meu = p.turno_padrao;
      return !!meu && origemListada.has(meu);
    }

    // quanto tempo de relogio o turno rende naquele dia
    const rendeNoDia = (iso, t) => {
      const i = R.inicioMin(t), f = fimNoDia(iso, t);
      return (i === null || f === null) ? 0 : Math.max(0, f - i);
    };

    // o horario de abertura do dia: o mais cedo que ainda rende
    const aberturaCache = {};
    const aberturaDe = (iso) => {
      if (iso in aberturaCache) return aberturaCache[iso];
      let melhor = null;
      trabalhaveis.forEach(t => {
        if (t.especial) return;
        if (rendeNoDia(iso, t) < MIN_FECHA_CEDO) return;
        if (!melhor || R.inicioMin(t) < R.inicioMin(melhor)) melhor = t;
      });
      aberturaCache[iso] = melhor;
      return melhor;
    };

    // Numeros proprios de um dia especial (minimo/maximo por cargo).
    const ajustesDe = {};
    (ctx.especiais || []).forEach(e => {
      (e.ajustes || []).forEach(x => {
        ajustesDe[e.data + '|' + x.cargo_id + '|' + (x.rotulo || '')] = x;
      });
    });
    const temAjuste = Object.keys(ajustesDe).length > 0;
    function minMaxNoDia(iso, c) {
      let mn = c.minimo || 0;
      let mx = (c.maximo === null || c.maximo === undefined || c.maximo === '')
        ? null : Number(c.maximo);
      if (temAjuste) {
        const a = ajustesDe[iso + '|' + c.cargo_id + '|' + (c.rotulo || '')];
        if (a) {
          if (a.minimo !== null && a.minimo !== undefined && a.minimo !== '') mn = Number(a.minimo);
          if ('maximo' in a) mx = (a.maximo === '' || a.maximo === null) ? null : Number(a.maximo);
        }
      }
      if (mx !== null) mx = Math.max(mx, mn);
      return { minimo: mn, maximo: mx };
    }
    const codsEspeciais = [...new Set(Object.keys(especialDe).map(k => especialDe[k]))];
    const ehEspecial = (iso) => especialDe[iso] !== undefined;

    // ---- turnos que cada pessoa pode receber (espelha a regra 10) ----
    function turnosDe(p) {
      const escala = R.tipoEscalaDe(p, cargoPor[p.cargo_id]);
      let lista = trabalhaveis;
      if (p.turno_fixo) {
        lista = lista.filter(t => t.codigo === p.turno_fixo);
      } else {
        const perm = p.turnos_permitidos;
        const antes = lista;
        lista = lista.filter(t => {
          if (perm && perm.length) return perm.includes(t.codigo);
          if (t.especial) return false;                 // C, D, L: so quem foi nomeada
          if (t.tipo_escala && t.tipo_escala !== escala) return false;
          // Na 12x36 so UMA turma trabalha por dia, entao ela tem de
          // cobrir o dia inteiro: quem esta escalado pode entrar em
          // qualquer um dos horarios do rodizio. Prender cada um no
          // horario de costume deixaria metade do dia descoberta.
          if (escala === '12x36') return true;
          // Turma fechada: nos dias em que o grupo esta sozinho na casa
          // ele tem de cobrir o dia inteiro, pelo mesmo motivo da 12x36.
          // Prender cada um no horario de costume deixaria metade do dia
          // descoberta e o buraco viraria diaria.
          if (turmaFechadaDe(p)) return true;
          // Rodizio da hora de entrada: o horario e do dia, nao da
          // pessoa. Ela pode receber qualquer um dos horarios do cargo.
          if (rodiziaTurnoDe(p)) return true;
          // Fora dela, vale o turno do cadastro dela. Ninguem e empurrado
          // para um horario que nao e o seu: o que faltar para fechar a
          // cobertura vira diaria.
          if (p.turno_padrao) return t.codigo === p.turno_padrao;
          return true;
        });
        // se o turno do cadastro nao existe mais, nao deixa a pessoa
        // sem nenhum turno possivel
        if (!lista.length && !(perm && perm.length)) {
          lista = antes.filter(t => !t.especial
            && (!t.tipo_escala || t.tipo_escala === escala));
        }
      }
      if (p.hora_limite) {
        const lim = R.hhmmEmMin(p.hora_limite);
        // De proposito o filtro e por TURNO, nao por dia: em dia que
        // fecha mais cedo ate a Turma B sairia dentro do limite, mas
        // dar esse turno a ela aqui o deixaria valendo no mes inteiro.
        // Fica de fora - o validador ja sabe que naquele dia nao e
        // furo, entao escalar a mao continua possivel.
        lista = lista.filter(t => {
          const f = R.fimMin(t);
          if (f === null) return true;
          return f <= (lim <= R.hhmmEmMin(t.hora_inicio) ? lim + 1440 : lim);
        });
      }
      return lista;
    }

    // ---- quem entra no modelo ----
    const ativos = [], parados = [];
    pessoas.forEach(p => {
      // Ferias/afastamento que pegam o periodo INTEIRO: a pessoa nem entra
      // no modelo. Se pegam so um pedaco, ela entra normal - os dias do
      // periodo ja chegaram aqui como FE/AT dentro de ctx.fixos, entao o
      // solver nao tem o que decidir neles.
      if (R.foraDoPeriodoTodo(p, ctx.inicio, ctx.fim)) {
        parados.push({ pessoa: p, motivo: p.status === 'ferias' || p.status === 'afastado'
          ? p.status : p.status === 'aviso' ? 'desligada' : 'fora do contrato' }); return;
      }
      const ts = turnosDe(p);
      if (!ts.length) { parados.push({ pessoa: p, motivo: 'sem turno permitido' }); return; }
      if (!datas.some(iso => !fixo(p.id, iso))) {
        parados.push({ pessoa: p, motivo: 'mes ja preenchido' }); return;
      }
      // No dia de horario especial o turno vale para TODO MUNDO, mesmo
      // para quem tem turno fixo ou lista de turnos permitidos: naquele
      // dia os outros horarios nao existem. Por isso ele entra na lista
      // da pessoa - e `podeNoDia` cuida de ele so valer naquele dia.
      const extra = codsEspeciais
        .filter(cod => !ts.some(t => t.codigo === cod))
        .map(cod => turnoPor[cod]).filter(Boolean);
      // Em dia que fecha mais cedo, quem entra tarde demais passa para
      // o horario de abertura. Esse turno nao e dela no dia a dia, mas
      // precisa estar na lista aqui, senao o modelo nem chega a criar a
      // escolha - `podeNoDia` cuida de ele so valer naquele dia.
      // Em dia que fecha mais cedo quem nao rodizia entra no turno do
      // dia, que pode nao ser o dela: precisa estar na lista aqui,
      // senao o modelo nem chega a criar a escolha. `podeNoDia` cuida
      // de ele so valer naquele dia.
      // (o Salao tambem, desde 15/12/2026)
      const cedo = [];
      Object.keys(baseFechaCedo).forEach(iso => {
        const cod = baseFechaCedo[iso];
        if (ts.some(t => t.codigo === cod) || cedo.some(t => t.codigo === cod)) return;
        if (turnoPor[cod]) cedo.push(turnoPor[cod]);
      });
      // o codigo de outra unidade, so para quem tem cobertura la
      const fora = [...new Set((ctx.saidas || []).filter(sd => sd.pessoa_id === p.id)
        .map(sd => sd.cod))].map(cod => turnoPor[cod]).filter(Boolean);
      ativos.push({ p, turnos: ts.concat(extra, cedo, fora), turnosBase: ts, idx: ativos.length });
    });
    const porIdPessoa = {};
    ativos.forEach(a => { porIdPessoa[a.p.id] = a; });

    // ---- nomes de variavel ----
    const vx = (i, d, cod) => `x${i}_${d}_${cod}`;
    const vw = (i, d) => `w${i}_${d}`;

    // bin: 0/1. ger: inteira 0..99. cont: 0..99 sem ser inteira - serve
    // para penalidade do tipo "r >= a + b - 1", que no otimo ja cai em 0
    // ou 1 sozinha porque a e b sao binarias. Declarar inteira so daria
    // mais no que o solver ramificar, de graca.
    const bin = new ConjVar(), ger = new ConjVar(), cont = new ConjVar();
    const restr = [], estrut = [];
    const obj = Linha();
    // regras que ja chegam estouradas em dias que o gerador nao pode mexer
    const travadas = [];

    const por = (L, fim, marca) => {
      const corpo = L.corpo();
      if (!corpo.length) {
        // Restricao sem nenhuma variavel: os dias dela ja estao todos
        // decididos - semana anterior importada, ferias, ou marcacao a
        // mao que o usuario pediu para poupar. Nao ha o que restringir.
        //
        // Se ela ja esta estourada, o gerador nao tem como consertar, e
        // antes isso passava calado: o validador acusava depois e
        // parecia erro da geracao. Guarda para avisar - como informacao,
        // NAO como pedido para desfazer: esticar alguem de proposito, e
        // falar com a pessoa, e decisao de quem monta a escala.
        const m0 = fim.match(/^(<=|>=|=)\s*(-?[\d.]+)$/);
        if (m0) {
          const rhs = Number(m0[2]);
          const ok = m0[1] === '<=' ? 0 <= rhs : m0[1] === '>=' ? 0 >= rhs : rhs === 0;
          const chave = String(marca || '');
          if (!ok && chave && !travadas.some(t => t.marca === chave)) {
            const idx = chave.split('#')[1];
            travadas.push({
              marca: chave,
              familia: chave.split('#')[0],
              pessoa: (idx !== undefined && ativos[Number(idx)])
                ? ativos[Number(idx)].p.nome : null,
            });
          }
        }
        return;
      }
      restr.push(corpo.join('\n   ') + ' ' + fim);
      // a mesma restricao em forma de dados, para os testes conferirem
      // equacao por equacao contra o validador
      const m = fim.match(/^(<=|>=|=)\s*(-?[\d.]+)$/);
      estrut.push({ termos: L.pares().slice(), sinal: m[1], rhs: Number(m[2]), marca: marca || '' });
    };

    // =============================================================
    // variaveis de pessoa x dia x turno
    // =============================================================
    // Que turnos a pessoa pode receber NESTE dia. No dia de horario
    // especial, so o turno do dia; nos outros, a lista normal dela.
    const podeNoDia = (a, iso, cod) => {
      if (foraPelaOrigem(a.p, iso)) return false;
      // trabalho em outra unidade: so no dia em que quem ela cobre folga la
      const tu = turnoPor[cod];
      if (tu && tu.outra_unidade_id) {
        const sd = saidaEm[a.p.id + '|' + iso];
        return !!sd && sd.cod === cod;
      }
      const esp = especialDe[iso];
      if (esp !== undefined) return cod === esp;
      const base = a.turnosBase || a.turnos;
      // dia que fecha mais cedo: quem nao e de setor que rodizia vai
      // todo mundo para o turno do dia
      const bc = baseFechaCedo[iso];
      if (bc !== undefined) return cod === bc;        // o Salao tambem
      return base.some(t => t.codigo === cod);
    };

    ativos.forEach(a => {
      datas.forEach((iso, d) => {
        if (fixo(a.p.id, iso)) return;                 // dia ja decidido
        const L = Linha();
        a.turnos.forEach(t => {
          if (!podeNoDia(a, iso, t.codigo)) return;
          bin.add(vx(a.idx, d, t.codigo));
          L.add(1, vx(a.idx, d, t.codigo));
        });
        bin.add(vw(a.idx, d));
        L.add(-1, vw(a.idx, d));
        por(L, '= 0', 'w');                            // w = soma dos turnos do dia

        // Dia de festa que convoca o turno inteiro: ela trabalha, nao
        // e escolha do gerador. Ferias e atestado ja sairam antes, no
        // `fixo`. Entra no CEDE: se nao houver escala nenhuma com todo
        // mundo em pe, a tela diz quem teve de ficar de fora.
        if (convocadaNoDia(a.p, iso)) {
          const Lc = Linha();
          Lc.add(1, vw(a.idx, d));
          por(Lc, '= 1', 'convocada#' + a.idx);
        }
      });
    });

    // ---- cobertura em outra unidade ----
    // "sempre": no dia em que quem ela cobre folga la, ela vai (ordem;
    // so cede se nao houver escala nenhuma assim). "quando der": vai se
    // a casa dela nao precisar mais - nao ir custa menos que uma diaria
    // daqui, e la vira diaria.
    ativos.forEach(a => {
      datas.forEach((iso, d) => {
        const sd = saidaEm[a.p.id + '|' + iso];
        if (!sd || fixo(a.p.id, iso)) return;
        if (!podeNoDia(a, iso, sd.cod)) return;
        const x = vx(a.idx, d, sd.cod);
        if (sd.sempre) {
          const L = Linha(); L.add(1, x);
          por(L, '= 1', 'outra-unidade#' + a.idx);
        } else {
          const f = `fu${a.idx}_${d}`;
          bin.add(f); obj.add(PESO.foraDaCasa, f);
          const L = Linha(); L.add(1, x); L.add(1, f);
          por(L, '>= 1', 'fora-quando-der');
        }
      });
    });

    // trabalha no dia d? -> variavel ou constante
    const trab = (a, d) => {
      if (d < 0 || d >= datas.length) {
        const iso = R.maisDias(datas[0], d);
        return { tipo: 'const', valor: trabalhaFixo(a.p.id, iso) ? 1 : 0 };
      }
      const iso = datas[d];
      if (fixo(a.p.id, iso)) return { tipo: 'const', valor: trabalhaFixo(a.p.id, iso) ? 1 : 0 };
      return { tipo: 'var', nome: vw(a.idx, d) };
    };
    // trabalha no turno cod no dia d?
    const trabT = (a, d, cod) => {
      if (d < 0 || d >= datas.length) {
        const iso = R.maisDias(datas[0], d);
        return { tipo: 'const', valor: fixo(a.p.id, iso) === cod ? 1 : 0 };
      }
      const iso = datas[d];
      if (fixo(a.p.id, iso)) return { tipo: 'const', valor: fixo(a.p.id, iso) === cod ? 1 : 0 };
      if (!podeNoDia(a, iso, cod)) return { tipo: 'const', valor: 0 };
      return { tipo: 'var', nome: vx(a.idx, d, cod) };
    };
    // poe o termo na linha; o que for constante volta como numero
    const poe = (L, coef, termo) => {
      if (termo.tipo === 'var') { L.add(coef, termo.nome); return 0; }
      return coef * termo.valor;
    };

    // =============================================================
    // regras 2 e 3: folgas da semana (domingo a sabado)
    // =============================================================
    const semanas = {};
    datas.forEach((iso, d) => {
      const dom = R.maisDias(iso, -R.diaSemana(iso));
      (semanas[dom] = semanas[dom] || []).push(d);
    });
    const chavesSemana = Object.keys(semanas).sort();

    // =============================================================
    // CARGA PESADA - quantos que carregam mesa cada turno precisa ter
    // -------------------------------------------------------------
    // No Salao as mesas sao levantadas na abertura e arrumadas no
    // fechamento, entao CADA turma precisa do seu minimo - 2 na A e 2
    // na B, nao 4 em qualquer uma. `carrega_minimo` e o minimo de UMA
    // turma e `carrega_turnos` diz quais turmas contam.
    //
    // A conta e do SETOR, nao do cargo: somam-se garcons e cumins. Por
    // cargo nao cabia - de segunda a quinta sao 4 garcons com 2 na
    // Turma B, entao exigir 3 na Turma A deixaria a B com 1.
    //
    // Nao e restricao dura: custa `cargaPesada` e cede, porque emendar
    // 10h de descanso para arrumar quem levanta a mesa e pior. E nao
    // abre diaria - o aviso da regra 16 e o que aparece.
    // =============================================================
    (ctx.setores || []).forEach(sx => {
      const mn = Number(sx.carrega_minimo || 0) || 0;
      if (mn <= 0) return;
      if (setorIds && setorIds.length && setorIds.indexOf(sx.id) < 0) return;
      const codsBaseC = (sx.carrega_turnos || []).filter(cod => turnoPor[cod]);
      if (!codsBaseC.length) return;
      const minhas = ativos.filter(a => {
        if (!a.p.carrega_mesa) return false;
        const cg = cargoPor[a.p.cargo_id];
        return !!(cg && cg.setor_id === sx.id);
      });
      const fixasDoSetor = pessoas.filter(p => {
        if (!p.carrega_mesa || porIdPessoa[p.id]) return false;
        const cg = cargoPor[p.cargo_id];
        return !!(cg && cg.setor_id === sx.id);
      });

      // uma exigencia POR TURMA: precisa de quem carregue na abertura e
      // tambem no fechamento. Em dia de turno unico as duas somam, porque
      // a turma da manha e a da noite cabem no mesmo turno.
      const exigeDoDia = (iso) => {
        const umSo = (especialDe[iso] !== undefined) ? especialDe[iso]
          : (baseFechaCedo[iso] !== undefined ? baseFechaCedo[iso] : undefined);
        if (umSo === undefined) return codsBaseC.map(cod => ({ cods: [cod], mn: mn }));
        return [{ cods: [umSo], mn: mn * codsBaseC.length }];
      };

      datas.forEach((iso, d) => {
        exigeDoDia(iso).forEach((ex, j) => {
          const L = Linha(); let c = 0;
          minhas.forEach(a => {
            ex.cods.forEach(cod => { c += poe(L, 1, trabT(a, d, cod)); });
          });
          fixasDoSetor.forEach(p => {
            if (ex.cods.indexOf(fixo(p.id, iso)) >= 0) c += 1;
          });
          if (L.vazia()) return;                     // nada a decidir hoje
          const g = `cm_${sx.id.slice(0, 8)}_${d}_${j}`;
          ger.add(g); obj.add(PESO.cargaPesada, g);
          L.add(1, g);
          por(L, '>= ' + (ex.mn - c), 'carrega-mesa');
        });
      });
    });

    // =============================================================
    // PISO DE DIAS NA SEMANA, por cargo
    // -------------------------------------------------------------
    // Os garcons sao 10 e a cobertura pede 31 turnos por semana: 3,1
    // por pessoa. Como o "ate4" so poe teto, o gerador equilibrava os
    // dias no MES (todos com 12 ou 13) mas dentro de uma semana um
    // fazia 2 e na outra 4. 31 turnos em 10 pessoas da, no melhor
    // caso, nove com 3 dias e uma com 4 - entao 2 dias e desequilibrio
    // evitavel, nao aritmetica.
    //
    // O piso e a propria conta: turnos pedidos na semana dividido pela
    // gente do cargo, arredondado para baixo. Vale so na semana
    // inteira e sem ferias, atestado ou dia de festa no meio.
    // =============================================================
    const pisoDoCargo = {};
    (function () {
      const porCargoDia = {};
      // a cobertura crua: `exigencias` so e montada mais abaixo, e para
      // esta conta o numero do cadastro basta
      // com data de inicio na cobertura, o jogo que vale no fim da janela
      const valeFim = R.coberturaVale ? R.coberturaVale(ctx.cobertura) : () => true;
      (ctx.cobertura || []).forEach(c => {
        if (!valeFim(c, ctx.fim)) return;
        const k = c.cargo_id + '|' + c.dia_semana;
        const e = porCargoDia[k] = porCargoDia[k] || { geral: 0, porTurno: 0 };
        // o alvo e o IDEAL quando ele existe, nao o minimo: nos cumins
        // a casa quer 5 de segunda a quinta (38 na semana), e e por
        // esse numero que a gente do cargo se divide. Decidido pelo
        // Wagner em 09/12/2026.
        const mn = (c.ideal === null || c.ideal === undefined || c.ideal === '')
          ? (c.minimo || 0) : Math.max(Number(c.ideal), c.minimo || 0);
        if (c.turnos && c.turnos.length) e.porTurno += mn;
        else e.geral = Math.max(e.geral, mn);
      });
      const quantos = {};
      pessoas.forEach(p => { quantos[p.cargo_id] = (quantos[p.cargo_id] || 0) + 1; });
      Object.keys(quantos).forEach(cid => {
        let total = 0;
        for (let ds = 0; ds < 7; ds++) {
          const e = porCargoDia[cid + '|' + ds];
          if (e) total += Math.max(e.geral, e.porTurno);
        }
        pisoDoCargo[cid] = quantos[cid] ? Math.floor(total / quantos[cid]) : 0;
      });
    })();

    ativos.forEach(a => {
      // a 12x36 nao fecha semana num numero fixo de dias (da 4 numa
      // semana e 3 na outra) e nunca tem folga colada
      if (revDe(a.p)) return;
      if (temRodizioFixo(a.p)) return;     // o rodizio fixo ja decide a semana
      const escala = R.tipoEscalaDe(a.p, cargoPor[a.p.cargo_id]);
      const ritmo = R.ritmoDe(escala);
      const trabAlvo = ritmo.trabalho, folgas = ritmo.folgas;

      chavesSemana.forEach((dom, k) => {
        const dias = semanas[dom];
        const inteira = dias.length === 7;
        // semana inteira antes da mudanca de cargo: e historico, ja
        // trabalhado no ritmo do cargo anterior - nao se cobra o de hoje
        if (R.noCargoAnterior && R.noCargoAnterior(a.p, datas[dias[dias.length - 1]])) return;

        // regra 11: FG - folga concedida. Se o supervisor ja marcou uma
        // FG nessa semana, o dia esta cumprido: a semana passa a pedir
        // um dia de trabalho a menos, senao o gerador tentaria repor o
        // dia e sobraria so uma folga F.
        const fg = dias.filter(d => R.ehConcedida(fixo(a.p.id, datas[d]))).length;

        // Ausencia ja lancada no dia - ferias, atestado, falta, banco de
        // horas - tambem cumpre o dia. O validador sempre contou assim
        // ("trab + ausencias + concedidas = devidos"); aqui nao, e por
        // isso a semana de volta das ferias pedia 5 dias trabalhados em
        // 2 dias livres e o setor inteiro saia inviavel.
        const ausFixas = dias.filter(d => {
          const cod = fixo(a.p.id, datas[d]);
          if (!cod || cod === 'F' || R.ehConcedida(cod)) return false;
          const t = turnoPor[cod];
          return !!(t && !t.trabalha);
        }).length;

        // Dia de festa que nao e dela, ou setor fechado naquele dia: ela
        // esta parada por ordem de quem monta a escala, nao por escolha
        // do gerador. Conta igual a ferias - senao a semana de 20/12
        // pedia 5 dias de trabalho em 5 dias disponiveis, sem folga
        // possivel, e TODOS os setores fechavam cedendo na conta da
        // semana.
        const foraFesta = dias.filter(d => {
          const iso = datas[d];
          if (fixo(a.p.id, iso)) return false;      // ja contado acima
          return foraPelaOrigem(a.p, iso);
        }).length;

        // Ferias e atestado tiram dias da semana. Dia de festa que nao e
        // dela, nao: ele CONTA COMO FOLGA (decisao de 10/12/2026). Quem
        // folga 24 e 25/12 ja tem as duas folgas da semana e trabalha os
        // outros 5 dias. Antes a semana com festa so tinha teto, e o
        // gerador chegou a dar 0 dias ao Ronei e 2 ao Jonnatan.
        const paradas = ausFixas;
        const alvo = Math.max(0, Math.min(trabAlvo - fg - paradas,
          dias.length - fg - paradas - foraFesta));

        const L = Linha(); let c = 0;
        dias.forEach(d => { c += poe(L, 1, trab(a, d)); });
        if (L.vazia()) return;                         // semana toda fixa

        if (inteira && paradas) {
          // Semana com ferias ou afastamento no meio nao e semana de
          // trabalho: nao se cobra dela o numero exato de dias. Antes
          // disto a conta "4 dias menos 4 de ferias" dava ZERO, e a
          // pessoa que volta na quinta ficava proibida de trabalhar os
          // dias que sobraram - ou o setor saia inviavel, quando outra
          // regra (o rodizio de Natal x Ano Novo) mandava ela entrar.
          //
          // O teto e proporcional: dos 7 dias da semana ela pegou so
          // alguns, entao trabalha a mesma fatia. Quem volta com 3 dias
          // livres numa escala de 4 por semana faz no maximo 2
          // (3 x 4 / 7 = 1,7, arredondado para cima).
          const livres = Math.max(0, dias.length - paradas - fg - foraFesta);
          const teto = Math.min(trabAlvo, Math.ceil(livres * trabAlvo / 7));
          por(L, '<= ' + (teto - c), 'semana-parcial#' + a.idx);
          return;
        }

        if (inteira && !ritmo.exato) {
          // ate4: no maximo o alvo. Trabalhar menos e folga extra, e
          // folga extra nao custa nada - quem decide quantos dias a
          // casa precisa e a cobertura, nao o relogio da pessoa.
          por(L, '<= ' + (alvo - c), 'semana#' + a.idx);
          // ...mas nao abaixo do que a conta do cargo da para todos.
          const piso = Math.min(alvo, pisoDoCargo[a.p.cargo_id] || 0);
          if (piso > 0) {
            const Lp = Linha(); let cp = 0;
            dias.forEach(d => { cp += poe(Lp, 1, trab(a, d)); });
            if (!Lp.vazia()) {
              // folga paga: o piso cede, custando `pisoSemana` por dia
              // abaixo dele. Nao e proibido ficar abaixo - e so pior
              // que ficar parelho.
              const gp = `ps_${a.idx}_${k}`;
              ger.add(gp); obj.add(PESO.pisoSemana, gp);
              Lp.add(1, gp);
              por(Lp, '>= ' + (piso - cp), 'piso-semana#' + a.idx);
            }
          }
        } else if (inteira) {
          por(L, '= ' + (alvo - c), 'semana#' + a.idx);
        } else {
          // semana cortada pela janela: nao cobra o numero exato, so nao
          // deixa passar do ritmo nem virar semana inteira de folga
          por(L, '<= ' + (Math.min(alvo, dias.length) - c), 'semana-parcial#' + a.idx);
          por(L, '>= ' + (Math.max(0, dias.length - folgas) - c), 'semana-parcial#' + a.idx);
          return;
        }

        // ---- pares de folga seguidas dentro da semana ----
        // Semana partida por ferias, atestado ou dia de festa que nao e
        // dela nao tem "duas folgas coladas": os proprios dias parados
        // ja aparecem colados, e na 4x3 o "exatamente um par" viraria
        // contradicao. O validador tambem nao cobra a semana nesse caso.
        if (paradas || foraFesta) return;
        if (folgaEmendadaDe(a.p) === 'indiferente') return;
        const pares = [];
        for (let j = 0; j < 6; j++) {
          const t1 = trab(a, dias[j]), t2 = trab(a, dias[j + 1]);
          if (t1.tipo === 'const' && t1.valor === 1) continue;    // ja trabalha fixo
          if (t2.tipo === 'const' && t2.valor === 1) continue;
          const nome = `pr${a.idx}_${k}_${j}`;
          bin.add(nome); pares.push(nome);
          // par <= folga(dia)   ->   par + trabalha(dia) <= 1
          [t1, t2].forEach(t => {
            const Lp = Linha(); Lp.add(1, nome);
            const cc = poe(Lp, 1, t);
            por(Lp, '<= ' + (1 - cc), 'par');
          });
          // par >= folga(d1)+folga(d2)-1  ->  par + trab1 + trab2 >= 1
          const Lq = Linha(); Lq.add(1, nome); let cq = 0;
          cq += poe(Lq, 1, t1); cq += poe(Lq, 1, t2);
          por(Lq, '>= ' + (1 - cq), 'par');
        }
        if (!pares.length) return;

        const Lp = Linha();
        pares.forEach(n => Lp.add(1, n));
        // As folgas da semana podem ser seguidas ou separadas - o que
        // se cobra e a quantidade. Ficar juntas e melhor para quem
        // trabalha, entao continua valendo como preferencia; se nao
        // der, paga a penalidade e segue. Era regra na 4x3 e travava
        // escala que fechava bem de outro jeito.
        // Folgas emendadas "obrigatorio" na ficha: nao tem como pagar
        // para separar (o Francisco).
        if (folgaEmendadaDe(a.p) === 'obrigatorio') {
          por(Lp, '>= 1', 'folga-emendada#' + a.idx);
          return;
        }
        const nome = `sp${a.idx}_${k}`;
        bin.add(nome); obj.add(PESO.separada, nome);
        Lp.add(1, nome);
        por(Lp, '>= 1', 'folga-colada');
      });
    });

    // =============================================================
    // folgas fixas em rodizio (o estoque)
    // -------------------------------------------------------------
    // No dia de folga do rodizio, folga; nos outros, trabalha. Duas
    // excecoes, combinadas em 10/12/2026: no dia em que o setor abre por
    // festa (24 e 31/12) a folga do rodizio cai e ele trabalha; no dia em
    // que o setor fecha (25/12 e 01/01) ele folga. Quem folgaria qua+sab
    // fica com 4 dias nessas semanas - o supervisor ajusta a mao.
    // =============================================================
    ativos.forEach(a => {
      if (!temRodizioFixo(a.p)) return;
      const st = setorDaPessoa(a.p);
      datas.forEach((iso, d) => {
        if (fixo(a.p.id, iso)) return;
        if (foraPelaOrigem(a.p, iso)) return;        // setor fechado: ja e folga
        const L = Linha(); const c = poe(L, 1, trab(a, d));
        if (L.vazia()) return;
        // abre por festa: o setor esta na lista do dia (24/12) OU o dia
        // convoca o turno dele (31/12 convoca todo o turno da manha)
        const abreFesta = !!(abreNoDiaSetor[iso] && st && abreNoDiaSetor[iso].has(st))
          || convocadaNoDia(a.p, iso);
        const folga = R.folgaDoRodizio(a.p, iso) && !abreFesta;
        por(L, '= ' + ((folga ? 0 : 1) - c), 'rodizio#' + a.idx);
      });
    });

    // =============================================================
    // regra 3b: rodizio de quem fica com o 4o dia (escala "ate4")
    // -------------------------------------------------------------
    // Na "ate4" sobra gente: a maioria faz 3 dias e um ou outro faz 4,
    // conforme o que a casa precisa. Sem isto o resolvedor escolhia
    // sempre a mesma pessoa - no empate ele pega a primeira da lista.
    // Aqui a conta cresce para quem repete: uma variavel que e maior ou
    // igual ao numero de semanas de 4 dias de CADA um, e o objetivo
    // empurra ela para baixo. Resultado: ninguem pega o 4o dia duas
    // vezes enquanto outro nao pegou nenhuma.
    // =============================================================
    (() => {
      const deAte4 = ativos.filter(a =>
        !revDe(a.p) && R.tipoEscalaDe(a.p, cargoPor[a.p.cargo_id]) === 'ate4');
      if (deAte4.length < 2) return;
      const inteiras = chavesSemana.filter(dom => semanas[dom].length === 7);
      if (!inteiras.length) return;

      const m4 = 'm4';
      ger.add(m4); obj.add(PESO.quartoDia, m4);
      deAte4.forEach(a => {
        const Lq = Linha(); let cq = 0;
        inteiras.forEach((dom, k) => {
          const q = `q4_${a.idx}_${k}`;
          bin.add(q);
          // q >= (dias trabalhados) - 3   ->   soma - q <= 3
          const L = Linha(); let c = 0;
          semanas[dom].forEach(d => { c += poe(L, 1, trab(a, d)); });
          if (L.vazia()) return;
          L.add(-1, q);
          por(L, '<= ' + (3 - c), 'quarto-dia#' + a.idx);
          Lq.add(1, q);
        });
        if (Lq.vazia()) return;
        Lq.add(-1, m4);
        por(Lq, '<= ' + (0 - cq), 'quarto-dia#' + a.idx);
      });
    })();

    // =============================================================
    // regra 4: no maximo 6 dias seguidos (pega a virada de mes)
    // =============================================================
    // Teto de dias seguidos: do setor, quando ele diz; senao o da casa.
    const setorPor = {};
    (ctx.setores || []).forEach(x => { setorPor[x.id] = x; });
    const maxSeguidosDe = (p) => {
      const c = cargoPor[p && p.cargo_id];
      const st = c && setorPor[c.setor_id];
      const n = st && Number(st.max_dias_seguidos);
      return (n && n > 0) ? n : R.MAX_SEGUIDOS;
    };
    ativos.forEach(a => {
      const teto = maxSeguidosDe(a.p);
      const janela = teto + 1;
      for (let d = -teto; d + teto < datas.length; d++) {
        const L = Linha(); let c = 0;
        for (let j = 0; j < janela; j++) c += poe(L, 1, trab(a, d + j));
        por(L, '<= ' + (teto - c), 'seguidos#' + a.idx);
      }
    });

    // =============================================================
    // regra 5: pelo menos 1 domingo de folga no mes
    // =============================================================
    const domingos = datas.filter(iso => R.diaSemana(iso) === 0);
    if (domingos.length) { ger.add('mdom'); obj.add(PESO.domingo, 'mdom'); }

    // Fora do Salao (decisao de 10/12/2026): ciclo de 3 domingos
    // trabalhados e 1 de folga, por pessoa - supervisao tambem. O Salao
    // (rodizio de horario e 12x36) segue a regra antiga: pelo menos 1.
    const domExato = (p) => !revDe(p) && !rodiziaTurnoDe(p);

    ativos.forEach(a => {
      if (!domingos.length) return;
      // O estoque tem folga fixa em rodizio, e com 4 dias de folga
      // permitidos para os dois, um deles folga TODO domingo: 1 por mes
      // nao cabe na aritmetica. Fica de fora.
      if (temRodizioFixo(a.p)) return;
      if (domExato(a.p)) {
        // CICLO: a cada 4 domingos seguidos, exatamente 1 de folga - trabalha
        // 3, folga 1 (decisao de 10/12/2026). Conta os domingos que vieram da
        // escala anterior (ate 3 para tras, so os que estao gravados): quem
        // folgou em 06/12 folga de novo em 03/01.
        const podeDom = typeof R.podeFolgarDomingo === 'function'
          ? R.podeFolgarDomingo(a.p) : true;
        const seq = [];
        for (let k = 3; k >= 1; k--) {
          const iso = R.maisDias(domingos[0], -7 * k);
          if (fixo(a.p.id, iso)) seq.push(iso); else seq.length = 0;
        }
        domingos.forEach(iso => seq.push(iso));
        for (let i = 0; i < seq.length; i++) {
          const W = seq.slice(i, i + 4);
          if (!W.some(iso => iso >= ctx.inicio)) continue;   // so passado
          let folgaFixa = 0, fora = false, nVar = 0;
          const L = Linha();
          W.forEach(iso => {
            const cod = fixo(a.p.id, iso);
            if (cod) {
              const t = turnoPor[cod];
              if (cod === 'F') folgaFixa++;
              else if (t && !t.trabalha) fora = true;      // ferias, atestado, FG
              return;
            }
            if (iso < ctx.inicio) return;
            if (foraPelaOrigem(a.p, iso)) { fora = true; return; }
            poe(L, 1, trab(a, diaIdx[iso]));                // sem fixo: e variavel
            nVar++;
          });
          if (folgaFixa > 1 || L.vazia()) continue;
          // folgas na janela = folgaFixa + (nVar - trabalhados) <= 1
          // Teto (no maximo 1 de folga) e piso (pelo menos 1) tem marcas
          // diferentes desde 23/12/2026: na valvula, folgar um domingo a
          // MAIS (excecao, aviso) cede antes de ficar SEM domingo (erro).
          // Com a mesma marca o gerador deixou a Elinara sem domingo em
          // vez de adiantar o da Kamilla.
          por(L, '>= ' + (nVar - (1 - folgaFixa)), 'domingo-teto#' + a.idx);
          // e >= 1 quando a janela tem os 4 domingos e nada de ferias no meio
          if (W.length === 4 && !fora && podeDom) {
            por(L, '<= ' + (nVar - (1 - folgaFixa)), 'domingo#' + a.idx);
          }
        }
        return;
      }
      // folga presa em dias que nao incluem domingo: a regra 5 nao cabe
      const podeDom = typeof R.podeFolgarDomingo === 'function'
        ? R.podeFolgarDomingo(a.p) : true;
      // Pelo menos 1 domingo de folga no MES CIVIL, cobrado na escala que
      // tem o ultimo domingo do mes; os domingos de antes da janela vem da
      // escala anterior (17/12/2026 - com escala de 4 semanas o mes
      // inteiro quase nunca cabia na janela e a regra nao valia).
      if (podeDom && typeof R.mesesQueFecham === 'function') {
        R.mesesQueFecham(ctx.inicio, ctx.fim).forEach(({ domingos: doMes }) => {
          const L = Linha(); let c = 0, buraco = false;
          doMes.forEach(iso => {
            if (iso >= ctx.inicio) { c += poe(L, 1, trab(a, diaIdx[iso])); return; }
            const cod = fixo(a.p.id, iso);
            if (!cod) { buraco = true; return; }
            if (trabalhaFixo(a.p.id, iso)) c++;
          });
          if (buraco || L.vazia()) return;             // entrou no meio do mes / ja decidido
          por(L, '<= ' + (doMes.length - 1 - c), 'domingo#' + a.idx);
        });
      }
      // justica: ninguem trabalha mais domingos que o teto comum
      const Lj = Linha(); let cj = 0;
      domingos.forEach(iso => { cj += poe(Lj, 1, trab(a, diaIdx[iso])); });
      if (Lj.vazia()) return;                         // domingos ja decididos
      Lj.add(-1, 'mdom');
      por(Lj, '<= ' + (-cj), 'domingo-justo');
    });

    // =============================================================
    // Folga de segunda a sexta (10/12/2026)
    // -------------------------------------------------------------
    // A equipe e a minima: folga no sabado vira diaria no fim de
    // semana. O sabado continua permitido quando nao ha outro jeito de
    // fechar as 2 folgas - so custa um pouco. O domingo ja esta preso
    // na regra acima (1 por mes). Supervisao e estoque folgam em
    // qualquer dia; o Salao tem as regras dele.
    // =============================================================
    const folgaQualquerDia = (p) => {
      const c = cargoPor[p.cargo_id];
      const sx = c && (ctx.setores || []).find(x => x.id === c.setor_id);
      const nome = String((sx && sx.nome) || '').normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return /^supervis|^estoque/.test(nome);
    };
    ativos.forEach(a => {
      if (!domExato(a.p) || temRodizioFixo(a.p) || folgaQualquerDia(a.p)) return;
      datas.forEach((iso, d) => {
        if (R.diaSemana(iso) !== 6) return;
        if (fixo(a.p.id, iso) || foraPelaOrigem(a.p, iso)) return;
        const t = trab(a, d);
        if (t.tipo !== 'var') return;
        const sb = `sb_${a.idx}_${d}`;
        bin.add(sb); obj.add(PESO.sabado, sb);
        const L = Linha(); L.add(1, sb); L.add(1, t.nome);
        por(L, '>= 1', 'sabado');
      });
    });

    // =============================================================
    // Nao existe teto de domingos de folga: o minimo e 1 por mes
    // (regra 5, acima) e nao ha maximo.
    // =============================================================
    const idxDe = (iso) => R.emDias(iso) - R.emDias(datas[0]);

    // =============================================================
    // regra 10: dias de folga permitidos para a pessoa
    // O campo existia so no formulario - ninguem lia. Era por isso que
    // os dois do estoque, presos a qua/qui/sab/dom, folgavam na segunda.
    // Em dia que nao esta na lista dela, ela trabalha: ponto.
    // =============================================================
    ativos.forEach(a => {
      if (revDe(a.p)) return;              // na 12x36 o rodizio ja decide o dia
      const dp = a.p.dias_folga_permitidos;
      if (!dp || !dp.length) return;
      // lista curta demais nao cabe as folgas da semana: ignorar e deixar
      // o validador apontar, em vez de entregar um setor inviavel
      const precisa = (R.tipoEscalaDe(a.p, cargoPor[a.p.cargo_id]) === '4x3') ? 3 : 2;
      if (new Set(dp).size < precisa) return;
      datas.forEach((iso, d) => {
        if (dp.includes(R.diaSemana(iso))) return;
        const t = trab(a, d);
        if (t.tipo !== 'var') return;            // dia ja decidido
        const L = Linha();
        L.add(1, t.nome);
        por(L, '= 1', 'folga-permitida#' + a.idx);
      });
    });

    // =============================================================
    // regra 10b: 12x36 - dia sim, dia nao
    // O setor guarda a data em que o ciclo comeca e qual turma trabalha
    // nela; dai em diante as turmas se alternam a cada dia, e o ciclo
    // atravessa a semana. O dia nao e escolha do gerador: ou a pessoa
    // esta escalada, ou esta de folga. So o TURNO continua sendo
    // escolha dele (quem entra as 10:00 e quem entra as 12:00).
    //
    // Dia ja decidido - ferias, atestado, a semana que veio importada,
    // marcacao a mao - continua mandando mais que o revezamento.
    // =============================================================
    ativos.forEach(a => {
      const rev = revDe(a.p);
      if (!rev) return;
      datas.forEach((iso, d) => {
        const t = trab(a, d);
        if (t.tipo !== 'var') return;            // dia ja decidido
        const L = Linha();
        L.add(1, t.nome);
        por(L, '= ' + (R.revezaTrabalha(rev, a.p.grupo_dias, iso) ? 1 : 0),
            '12x36#' + a.idx);
      });
    });

    // =============================================================
    // revezar o dia da folga de uma semana para a seguinte
    // Custo, nao trava: repetir o mesmo dia de folga duas semanas
    // seguidas pesa, mas nao impede. A semana anterior a janela entra
    // na conta - era onde estava o caso da supervisora que folgou
    // domingo e segunda em 06/12 e de novo em 13/12.
    // =============================================================
    (() => {
      let dom0 = ctx.inicio;
      while (R.diaSemana(dom0) !== 0) dom0 = R.maisDias(dom0, -1);
      const inicios = [R.maisDias(dom0, -7)];                  // a semana de antes
      for (let s = dom0; s <= ctx.fim; s = R.maisDias(s, 7)) inicios.push(s);

      // folga no dia: constante quando ja esta decidido, senao 1 - trabalha
      const folga = (a, iso) => {
        const t = trab(a, idxDe(iso));
        return t.tipo === 'const'
          ? { k: R.ehFolga(fixo(a.p.id, iso)) ? 1 : 0 }
          : { v: t.nome };
      };
      // Garcom e cumim (decisao de 21/12/2026): quem folga num sabado
      // trabalha no proximo; o mesmo para o domingo.
      //  - os dois dias dentro da janela: RESTRICAO 'fim-de-semana'.
      //    Como peso, a regra fazia o resolvedor se perder no Salao (27
      //    a 35 diarias); como restricao ele acha a escala em segundos.
      //    Se um dia nao couber, o CEDE solta ela antes de qualquer
      //    outra (10000) e a tela diz com quem.
      //  - um dos dias ja gravado (a emenda com a semana anterior): peso
      //    PESO.fimDeSemana (2000, acima da diaria). Ali a folga pode ter vindo da escala
      //    importada, e a restricao deixava o modelo impossivel (quem
      //    folgou em 06/12 nao podia trabalhar em 13/12 pelo limite de
      //    dias seguidos).
      // Cede para o maximo do dia e para a semana de no maximo 4 folgas.
      const alternaFimDeSemana = (p) => {
        const c = cargoPor[p.cargo_id];
        return /^(garc|cumim)/.test(String((c && c.nome) || '').normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '').toLowerCase());
      };
      ativos.forEach(a => {
        if (revDe(a.p)) return;            // 12x36: o dia da folga ja esta decidido
        const alterna = alternaFimDeSemana(a.p);
        for (let s = 0; s + 1 < inicios.length; s++) {
          for (let dia = 0; dia < 7; dia++) {
            const f1 = folga(a, R.maisDias(inicios[s], dia));
            const f2 = folga(a, R.maisDias(inicios[s + 1], dia));
            if ('k' in f1 && 'k' in f2) continue;              // nada a escolher
            if (('k' in f1 && !f1.k) || ('k' in f2 && !f2.k)) continue;  // nao repete
            const fimDeSemana = alterna && (dia === 0 || dia === 6);
            if (fimDeSemana && !('k' in f1) && !('k' in f2)) {
              // folga1 + folga2 <= 1, com folga = 1 - trabalha
              const Lf = Linha(); Lf.add(-1, f1.v); Lf.add(-1, f2.v);
              por(Lf, '<= -1', 'fim-de-semana#' + a.idx);
              continue;
            }
            const r = `rep${a.idx}_${s}_${dia}`;
            cont.add(r);
            obj.add(fimDeSemana ? PESO.fimDeSemana : PESO.repeteFolga, r);
            // r >= folga1 + folga2 - 1
            const L = Linha(); let k = 0;
            [f1, f2].forEach(f => {
              if ('k' in f) k += f.k;
              else { L.add(-1, f.v); k += 1; }                 // folga = 1 - trabalha
            });
            L.add(-1, r);
            por(L, '<= ' + (1 - k), 'repete-folga');
          }
        }
      });
    })();

    // =============================================================
    // regras 6 e 7: 11h entre jornadas, 35h em volta da folga unica
    // -------------------------------------------------------------
    // Nenhuma das duas trava a escala. As 11h do art. 66 e as 35h da
    // Sumula 110 do TST, quando faltam, se pagam como hora extra - e
    // nao vale deixar um posto descoberto, nem chamar diarista, por
    // causa delas. Quem aponta e o validador, em ambar, para o RH
    // lancar as horas que faltaram.
    // =============================================================

    // =============================================================
    // preferencia: ficar no turno de costume
    // =============================================================
    ativos.forEach(a => {
      // No setor em rodizio nao existe "turno de costume": a hora de
      // entrada e do dia. Deixar esta preferencia ligada ali faria o
      // modelo grudar cada um no horario da ficha, que e exatamente o
      // que o rodizio desfaz.
      if (rodiziaTurnoDe(a.p)) return;
      const costume = turnoDeCostume(a, ctx);
      if (!costume) return;
      const fora = a.turnos.filter(t => t.codigo !== costume);
      if (!fora.length) return;
      const minhas = [];
      datas.forEach((iso, d) => {
        if (fixo(a.p.id, iso)) return;
        const nome = `tr${a.idx}_${d}`;
        bin.add(nome); obj.add(PESO.troca, nome);
        minhas.push(nome);
        const L = Linha(); let cf = 0;
        fora.forEach(t => { cf += poe(L, 1, trabT(a, d, t.codigo)); });
        L.add(-1, nome);
        por(L, '<= ' + (0 - cf), 'troca');
      });

      // ---- revezar: a conta cresce a cada troca da MESMA pessoa ----
      // Com o peso plano o modelo era indiferente entre mandar sempre a
      // mesma auxiliar para o intermediario da sexta e revezar entre as
      // da noite - e no empate ele escolhe sempre a primeira da lista.
      // Aqui a 1a troca dela no periodo nao custa nada alem do peso
      // plano la de cima, a 2a custa um degrau, a 3a dois, e assim por
      // diante. E o mesmo jeito com que ele ja espalha as folgas.
      if (minhas.length < 2) return;
      const L2 = Linha();
      minhas.forEach(n => L2.add(1, n));
      for (let k = 1; k <= DEGRAUS_TROCA; k++) {
        const y = `tv${a.idx}_${k}`;
        bin.add(y); obj.add(PESO.revezaTurno * (k - 1), y);
        L2.add(-1, y);
      }
      // passou dos degraus, continua pagando o degrau mais caro
      const ov = `tvx${a.idx}`;
      cont.add(ov); obj.add(PESO.revezaTurno * DEGRAUS_TROCA, ov);
      L2.add(-1, ov);
      por(L2, '<= 0', 'reveza-turno#' + a.idx);
    });

    // =============================================================
    // preferencia: nao emendar menos de 11h de descanso
    // -------------------------------------------------------------
    // Vale para quem esta em setor de RODIZIO da hora de entrada e,
    // desde 23/12/2026, para quem tem mais de um horario possivel fora
    // dele (a folguista). Quem tem um horario so nao entra: o modelo
    // nao tem o que escolher, e cobrar dele o descanso seria so
    // empurrar a pessoa para a folga. Onde ele escolhe, entre dois
    // arranjos que cobrem o dia igual ele fica com o que nao gera hora
    // extra.
    //
    // Continua sendo preferencia barata: a Sumula 110 e o art. 66 da
    // CLT mandam PAGAR o que faltou, nao proibem a escala. O aviso
    // ambar para o RH continua saindo do validador do mesmo jeito.
    // =============================================================
    // O indice do dia entra no NOME da variavel, e o laco do descanso
    // comeca em -1 (ou -2) para enxergar a emenda com o mes anterior.
    // No formato LP o hifen e sinal de menos, nunca parte de um nome:
    // "d35_0_-2_B_A" chega no resolvedor como "d35_0_" menos "2_B_A" e
    // o modelo inteiro e recusado. Dia negativo vira "m1", "m2".
    const dn = (d) => (d < 0 ? 'm' + (-d) : String(d));

    // Pares de horario (sai no dia 1, entra no dia 2) que deixam menos
    // descanso do que a lei pede. `salto` 1 e dia seguido, 2 e com a
    // folga unica no meio (35h). A hora de SAIDA vem do dia, nao do
    // turno: em dia que fecha mais cedo todo mundo sai junto.
    const MIN_SEGUIDO = 11 * 60, MIN_FOLGA = 35 * 60;
    function curtoEntre(a, iso1, iso2, salto) {
      const alvo = salto === 1 ? MIN_SEGUIDO : MIN_FOLGA;
      const fora = [];
      a.turnos.forEach(t1 => {
        const fim = fimNoDia(iso1, t1);
        if (fim === null) return;
        a.turnos.forEach(t2 => {
          const ini = inicioNoDia(iso2, t2);
          if (ini === null) return;
          if ((ini + salto * 1440) - fim < alvo) fora.push([t1.codigo, t2.codigo, alvo - ((ini + salto * 1440) - fim)]);
        });
      });
      return fora;
    }

    // Horarios que a cobertura de um cargo cobra por nome, em ordem.
    // No Salao: "Turma A" pede ["T1"] e "Turma B" pede ["T2"] (siglas desde 22/12/2026).
    const rodizioPorCargo = {};
    function horariosDoRodizio(cid) {
      if (cid in rodizioPorCargo) return rodizioPorCargo[cid];
      const vistos = [];
      (ctx.cobertura || []).forEach(c => {
        if (c.cargo_id !== cid) return;
        if (!c.turnos || c.turnos.length !== 1) return;   // so o rotulo de UM turno
        if (vistos.indexOf(c.turnos[0]) < 0) vistos.push(c.turnos[0]);
      });
      rodizioPorCargo[cid] = vistos;
      return vistos;
    }

    // 11h entre jornadas e 35h em volta da folga unica, por pessoa.
    // Usadas no rodizio do Salao e, fora dele, por quem tem mais de
    // um horario possivel (logo abaixo).
    // `porHora`: peso por hora que falta (fora do rodizio); sem ele vale
    // o peso fixo do Salao.
    const pesoDescanso = (porHora, falta, fixoPeso) =>
      porHora ? Math.max(1, Math.round(porHora * falta / 60)) : fixoPeso;
    function poeDescanso11(a, porHora) {
      // comeca em -1 para pegar a emenda com o mes anterior: o dia
      // de la ja esta decidido, mas o primeiro dia daqui ainda nao
      for (let d = -1; d + 1 < datas.length; d++) {
        const iso1 = d < 0 ? R.maisDias(datas[0], d) : datas[d];
        const iso2 = datas[d + 1];
        curtoEntre(a, iso1, iso2, 1).forEach(([c1, c2, falta]) => {
          const v1 = trabT(a, d, c1), v2 = trabT(a, d + 1, c2);
          // os dois ja decididos: nada a escolher, nao vale variavel
          if (v1.tipo !== 'var' && v2.tipo !== 'var') return;
          const nome = `d11_${a.idx}_${dn(d)}_${c1}_${c2}`;
          bin.add(nome); obj.add(pesoDescanso(porHora, falta, PESO.descanso11), nome);
          const L = Linha(); let c = 0;
          c += poe(L, 1, v1);
          c += poe(L, 1, v2);
          L.add(-1, nome);
          por(L, '<= ' + (1 - c), 'descanso11');
        });
      }
    }
    function poeDescanso35(a, porHora) {
      // ---- 35h em volta da FOLGA UNICA (Sumula 110 do TST) ----
      // Um dia de folga entre dois de trabalho tem de dar 35h: as 24h
      // do repouso mais as 11h entre jornadas. Quem fecha a casa as
      // 00:00, folga e volta as 10:00 fica com 34h - falta 1h, que
      // vira hora extra.
      //
      // So importa onde o modelo ESCOLHE o horario. Voltar as 12:00 em
      // vez de 10:00 fecha as 35h e nao tira ninguem do salao, entao
      // nao ha razao para pagar a hora extra.
      // idem: -2 pega a folga unica que comecou no mes anterior
      for (let d = -2; d + 2 < datas.length; d++) {
        const meio = trab(a, d + 1);
        // o dia do meio ja decidido como TRABALHO: nao e folga unica
        if (meio.tipo === 'const' && meio.valor === 1) continue;
        const isoA = d < 0 ? R.maisDias(datas[0], d) : datas[d];
        const isoB = datas[d + 2];
        curtoEntre(a, isoA, isoB, 2).forEach(([c1, c2, falta]) => {
          const v1 = trabT(a, d, c1), v2 = trabT(a, d + 2, c2);
          if (v1.tipo !== 'var' && v2.tipo !== 'var') return;
          const nome = `d35_${a.idx}_${dn(d)}_${c1}_${c2}`;
          bin.add(nome); obj.add(pesoDescanso(porHora, falta, PESO.descanso35), nome);
          // trabalhou em c1, folgou no meio e voltou em c2
          //   v1 + v2 - meio - nome <= 1
          const L = Linha(); let c = 0;
          c += poe(L, 1, v1);
          c += poe(L, 1, v2);
          c += poe(L, -1, meio);
          L.add(-1, nome);
          por(L, '<= ' + (1 - c), 'descanso35');
        });
      }
    }

    if (temRodizio) {
      ativos.forEach(a => {
        if (!rodiziaTurnoDe(a.p)) return;
        poeDescanso11(a);

        // ---- equilibrio entre os horarios de entrada ----
        // Sem isto a conta fecha torta: na escala de dezembro a
        // Lisaianny entrou 12 vezes as 10:00 e 2 as 12:00, e o Diego 3
        // e 11. Ninguem combinou isso - e so o que sobrou depois que o
        // resto do modelo se acomodou. A regra: no periodo inteiro, a
        // diferenca entre um horario e outro fica em no maximo 2.
        //
        // Passar disso nao e proibido, custa `equilibraAB` por dia de
        // diferenca a mais. Assim ele desempata a favor do parelho, mas
        // cede para o minimo, para o maximo e para as 11h - e as 35h,
        // que custam menos, e que cedem para ele.
        // Quais horarios se comparam: os que a cobertura DO CARGO
        // cobra por nome - no Salao, "Turma A" (A) e "Turma B" (B).
        // Nao da para comparar com M, I ou N: ninguem faz esses no dia
        // a dia, e exigir parelho com eles nao quer dizer nada.
        const codsAB = horariosDoRodizio(a.p.cargo_id)
          .filter(cod => a.turnos.some(t => t.codigo === cod));
        if (codsAB.length >= 2) {
          const linhasPorCod = [], constPorCod = [];
          codsAB.forEach(cod => {
            const L = Linha(); let c = 0;
            datas.forEach((iso, d) => {
              // dia de turno unico nao e nem A nem B: fica de fora
              if (ehEspecial(iso)) return;
              c += poe(L, 1, trabT(a, d, cod));
            });
            linhasPorCod.push(L); constPorCod.push(c);
          });
          const algumLivre = linhasPorCod.some(L => !L.vazia());
          if (algumLivre) {
            const g = `ab_${a.idx}`;
            // quem carrega mesa e chamada para a Turma A com mais
            // frequencia: o parelho dela custa quase nada, senao a
            // Turma A nao fecha os 3
            ger.add(g);
            obj.add(a.p.carrega_mesa ? PESO.cargaAB : PESO.equilibraAB, g);
            // para cada par de horarios: n_i - n_j <= 2 + g
            for (let i = 0; i < codsAB.length; i++) {
              for (let j = 0; j < codsAB.length; j++) {
                if (i === j) continue;
                const L = Linha();
                linhasPorCod[i].pares().forEach(([k, n]) => L.add(k, n));
                linhasPorCod[j].pares().forEach(([k, n]) => L.add(-k, n));
                L.add(-1, g);
                if (L.vazia()) continue;
                por(L, '<= ' + (2 - constPorCod[i] + constPorCod[j]), 'equilibra-ab');
              }
            }
          }
        }

        poeDescanso35(a);
      });
    }

    // Fora do rodizio, quem pode receber MAIS DE UM horario tambem
    // escolhe: a folguista que cobre o almoco de uma e o jantar da outra
    // (Iana na cozinha, Elinara no caixa, Antonio na churrasqueira, Ronei
    // na limpeza). Ate 23/12/2026 o descanso so contava no Salao, e o
    // gerador emendava jantar (sai 00:00) com almoco (entra 08:00) sem
    // ver: 17 avisos de 11h em jan/2027. Peso por hora que falta
    // (descansoHora), abaixo da diaria: arruma a ordem das folgas e dos
    // turnos quando da, sem trocar uma hora extra por outra.
    ativos.forEach(a => {
      if (temRodizio && rodiziaTurnoDe(a.p)) return;      // ja contou acima
      if (new Set(a.turnos.map(t => t.codigo)).size < 2) return;
      poeDescanso11(a, PESO.descansoHora);
      poeDescanso35(a, PESO.descansoHora);
    });

    // =============================================================
    // preferencia: espalhar os dias entre as pessoas do cargo
    // -------------------------------------------------------------
    // So vale onde o numero de dias NAO e fixo, ou seja na escala
    // "ate 4 dias": na 5x2 e na 4x3 a semana ja obriga o numero exato
    // e nao ha o que espalhar.
    //
    // Sem isto, trabalhar 3 dias em vez de 4 nao custa nada ao modelo,
    // entao ele nao se importa com QUEM fica com o dia a menos - e
    // concentra. No teste de 13/12 a 09/01 deu de 9 a 14 dias entre os
    // garcons, com o mesmo salario no fim do mes.
    //
    // Como se mede: duas marcas por cargo, o TOPO (>= os dias de cada
    // um) e o PISO (<= os dias de cada um). O custo e a distancia entre
    // elas. O modelo aperta ate onde a cobertura deixa, e larga na hora
    // em que apertar mais custaria gente a menos no salao.
    //
    // Fica de fora quem tem dia marcado a mao, ferias ou afastamento no
    // periodo: ela tem menos dias disponiveis que as outras, e cobrar
    // dela o mesmo numero seria errado.
    // =============================================================
    (() => {
      const porCargo = {};
      ativos.forEach(a => {
        if (revDe(a.p)) return;
        const esc = R.tipoEscalaDe(a.p, cargoPor[a.p.cargo_id]);
        if (R.ritmoDe(esc).exato) return;              // 5x2 e 4x3: ja e exato
        const temFixo = datas.some(iso => fixo(a.p.id, iso));
        if (temFixo) return;
        (porCargo[a.p.cargo_id] = porCargo[a.p.cargo_id] || []).push(a);
      });
      Object.keys(porCargo).forEach((cid, ci) => {
        const gente = porCargo[cid];
        if (gente.length < 2) return;                  // sozinha nao ha com quem empatar
        const topo = `pq${ci}`, piso = `pp${ci}`;
        cont.add(topo); cont.add(piso);
        obj.add(PESO.parelho, topo);
        obj.add(-PESO.parelho, piso);
        gente.forEach(a => {
          const Lt = Linha(); let ct = 0;
          datas.forEach((iso, d) => { ct += poe(Lt, 1, trab(a, d)); });
          if (Lt.vazia()) return;
          const Lp = Linha();
          Lt.pares().forEach(([k, n]) => Lp.add(k, n));
          Lt.add(-1, topo);
          por(Lt, '<= ' + (0 - ct), 'parelho#' + a.idx);
          Lp.add(-1, piso);
          por(Lp, '>= ' + (0 - ct), 'parelho#' + a.idx);
        });
      });
    })();

    // =============================================================
    // preferencia: o grupo de dias folga junto
    // -------------------------------------------------------------
    // Campo "Grupo de dias" da ficha. No Salao sao dois: o pessoal que
    // na escala antiga fazia o almoco (08:00 as 16:30) e o que fazia o
    // jantar (16:00 as 00:30). O pedido e que cada grupo trabalhe e
    // folgue nos mesmos dias, nao importa a que hora cada um entra.
    //
    // Cuidado para nao confundir com o campo Turma: turma e a HORA DE
    // ENTRADA (A entra 10:00, B entra 12:00) e as duas trabalham no
    // mesmo dia - a cobertura pede gente nos dois turnos todo dia. Por
    // isso o grupo de dias e um campo separado.
    //
    // Nao da para cumprir sempre: a cobertura minima muda de dia para
    // dia, entao em algum dia o grupo tem de se dividir. Por isso e
    // preferencia, nao regra. Para cada grupo e cada dia existe um
    // "dia oficial do grupo" (g): trabalha ou folga. Quem destoar do g
    // custa PESO.junto. O solver poe o g na maioria sozinho, entao o
    // que ele minimiza e exatamente quanta gente ficou de fora do
    // grupo. Uma diaria custa 1000, entao a cobertura sempre ganha.
    //
    // Quando o setor esta marcado como TURMA FECHADA isso deixa de ser
    // preferencia e vira regra: o dia do grupo vale para todo mundo
    // dele, e o solver nao pode desmanchar a turma nem para fechar a
    // cobertura (o que faltar vira diaria). Nesse caso o grupo tambem
    // ganha os dois horarios - ver turnosDe - senao o dia em que ele
    // esta sozinho na casa ficaria metade descoberto.
    // =============================================================
    const turmas = {};
    ativos.forEach(a => {
      if (revDe(a.p)) return;              // a 12x36 ja junta a turma
      const t = String(a.p.grupo_dias || '').trim();
      if (!t) return;
      // a chave leva o setor junto: dois setores podem ter um grupo com
      // o mesmo nome sem que um prenda o outro
      const c = cargoPor[a.p.cargo_id];
      const k = ((c && c.setor_id) || '-') + '|' + t;
      (turmas[k] = turmas[k] || []).push(a);
    });
    Object.keys(turmas).sort().forEach((chave, gi) => {
      const membros = turmas[chave];
      if (membros.length < 2) return;                  // grupo de um so: nada a juntar
      const fechada = turmaFechadaDe(membros[0].p);
      datas.forEach((iso, d) => {
        const g = `g${gi}_${d}`;
        bin.add(g);
        // Dia de horario especial: a turma deixa de ser fechada. Como
        // todo mundo faz o mesmo horario nesse dia, o grupo pode se
        // dividir - e e disso que o rodizio de Natal x Ano Novo
        // precisa, que nao segue Almoco e Jantar.
        const fechadaHoje = fechada && !ehEspecial(iso);
        membros.forEach(a => {
          const w = trab(a, d);
          if (fechadaHoje) {
            // Dia ja decidido - ferias, atestado, semana importada,
            // marcacao a mao - nao entra: senao as ferias de uma pessoa
            // mandariam o grupo inteiro folgar junto com ela.
            if (w.tipo !== 'var') return;
            const L = Linha();
            L.add(1, w.nome); L.add(-1, g);
            por(L, '= 0', 'turma-fechada#' + a.idx);
            return;
          }
          if (fechada && ehEspecial(iso)) return;   // grupo liberado nesse dia
          const dv = `jt${gi}_${a.idx}_${d}`;
          bin.add(dv); obj.add(PESO.junto, dv);
          // trabalhou num dia em que a turma folgou
          const L1 = Linha();
          const c1 = poe(L1, 1, w);
          L1.add(-1, g); L1.add(-1, dv);
          por(L1, '<= ' + (0 - c1), 'junto');
          // folgou num dia em que a turma trabalhou
          const L2 = Linha();
          const c2 = poe(L2, -1, w);
          L2.add(1, g); L2.add(-1, dv);
          por(L2, '<= ' + (0 - c2), 'junto');
        });
      });
    });

    // =============================================================
    // regra 13: feriados
    // -------------------------------------------------------------
    // Duas coisas diferentes, e as duas sao PREFERENCIA (a cobertura
    // sempre ganha delas):
    //
    // (a) nao concentrar folga no feriado. Trabalhar num feriado da um
    //     descontinho no objetivo. A conta de dias da semana e fechada
    //     (= 5 no 5x2, = 4 no 4x3), entao isso NAO faz ninguem
    //     trabalhar mais: so empurra a folga da pessoa para outro dia
    //     da mesma semana.
    //
    // (b) revezar entre um feriado e o seguinte: quem trabalha no
    //     Natal folga no Ano Novo, e vice-versa. Custa tanto trabalhar
    //     nos dois quanto folgar nos dois. Se a pessoa for a unica do
    //     cargo, o buraco custa 1000 + 2500 e ela trabalha nos dois
    //     mesmo - e o certo, a casa precisa dela.
    // =============================================================
    if (feriadosDentro.length) {
      ativos.forEach(a => {
        feriadosDentro.forEach(iso => {
          const t = trab(a, diaIdx[iso]);
          if (t.tipo === 'var') obj.add(-PESO.folgaFeriado, t.nome);
        });
      });

      for (let i = 0; i + 1 < feriadosDentro.length; i++) {
        const d1 = diaIdx[feriadosDentro[i]], d2 = diaIdx[feriadosDentro[i + 1]];
        ativos.forEach(a => {
          const t1 = trab(a, d1), t2 = trab(a, d2);
          if (t1.tipo !== 'var' && t2.tipo !== 'var') return;   // os dois ja decididos
          const amb = `fa${a.idx}_${d1}_${d2}`;    // trabalhou nos dois
          const nen = `fn${a.idx}_${d1}_${d2}`;    // folgou nos dois
          bin.add(amb); bin.add(nen);
          obj.add(PESO.reveza, amb);
          obj.add(PESO.reveza, nen);
          // amb >= t1 + t2 - 1
          const L1 = Linha(); let c1 = 0;
          c1 += poe(L1, 1, t1); c1 += poe(L1, 1, t2);
          L1.add(-1, amb);
          por(L1, '<= ' + (1 - c1), 'feriado-ambos');
          // nen >= 1 - t1 - t2
          const L2 = Linha(); let c2 = 0;
          c2 += poe(L2, -1, t1); c2 += poe(L2, -1, t2);
          L2.add(-1, nen);
          por(L2, '<= ' + (-1 - c2), 'feriado-nenhum');
        });
      }
    }

    // =============================================================
    // regra 13b: Natal x Ano Novo - a casa se divide em dois grupos
    // -------------------------------------------------------------
    // O combinado e simples e nao se negocia: quem trabalha em 24 e 25
    // de dezembro folga em 31 e 01, e quem folga em 24 e 25 trabalha em
    // 31 e 01. Cada par anda junto (quem trabalha no 24 trabalha no 25)
    // e os dois pares sao opostos.
    //
    // Nos quatro dias a cobertura minima continua valendo: se o grupo do
    // dia nao fechar, abre diaria - e o certo, a casa esta cheia.
    //
    // Estes dias sao os primeiros a serem decididos: a ORDEM poe esta
    // familia no topo, e o resto da escala se monta em volta deles.
    // Dia ja decidido (ferias, atestado, marcacao a mao) continua
    // mandando mais; se os dois lados ja estiverem gravados contra a
    // regra, a tela avisa em vez de travar.
    // =============================================================
    (() => {
      const acha = (suf) => {
        const iso = datas.filter(x => x.slice(4) === suf)[0];
        return iso === undefined ? null : diaIdx[iso];
      };
      const natal = ['-12-24', '-12-25'].map(acha).filter(d => d !== null);
      const ano   = ['-12-31', '-01-01'].map(acha).filter(d => d !== null);
      if (!natal.length || !ano.length) return;      // os quatro dias nao caem nesta escala

      // Cada pessoa pertence a UM par e nunca trabalha no outro.
      // Dentro do seu par ela trabalha o que a cobertura pedir - pode
      // folgar um dos dois dias. Ajuste de 09/12/2026: antes era
      // "trabalha nos dois ou folga nos dois", e quando o dia pedia
      // menos gente que o tamanho do grupo (24 e 31 sao quintas, com 4
      // garcons, e o grupo tem 5) o modelo tinha de passar do maximo.
      // Agora um folga - e segue sem trabalhar no outro par.
      //
      // Na conta: g = 1 quer dizer "esta pessoa e do Ano Novo".
      //   trabalha(24) + trabalha(25) <= 2*(1-g)
      //   trabalha(31) + trabalha(01) <= 2*g
      const gPar = (a) => 'fp' + a.idx;

      const ladoDo = (a, lista, quando) => {
        // quando = 0 (Natal, proibido se g=1) ou 1 (Ano Novo, se g=0)
        const L = Linha(); let c = 0, livres = 0;
        lista.forEach(d => {
          const t = trab(a, d);
          c += poe(L, 1, t);
          if (t.tipo === 'var') livres++;
        });
        if (!livres) return c;                 // os dias ja estao decididos
        const n = lista.length;
        // quando=0:  soma + n*g <= n       |  quando=1:  soma - n*g <= 0
        L.add(quando === 0 ? n : -n, gPar(a));
        por(L, '<= ' + ((quando === 0 ? n : 0) - c), 'feriado-par#' + a.idx);
        return c;
      };

      // Setor FECHADO no 25/12 e no 01/01 nao tem festa para dividir: a
      // equipe toda ja folga nos dois feriados, e 24 e 31 sao dias
      // normais. Sem isto, quem trabalhava 24 era empurrado para folgar
      // 31 e o Parque 10 inteiro folgava junto no 31 (16/12/2026).
      const feriadoDe = (suf) => datas.filter(x => x.slice(4) === suf)[0];
      const f25 = feriadoDe('-12-25'), f01 = feriadoDe('-01-01');
      const setorFora = (p, iso) => {
        const st = setorDaPessoa(p), fora = foraNoDia[iso];
        return !!(st && fora && fora.has(st));
      };
      const semFesta = (a) => !!(f25 && f01) && setorFora(a.p, f25) && setorFora(a.p, f01);

      ativos.forEach(a => {
        if (semFesta(a)) return;
        const livre = natal.concat(ano).some(d => trab(a, d).tipo === 'var');
        if (!livre) return;                    // tudo ja gravado a mao
        bin.add(gPar(a));
        const cN = ladoDo(a, natal, 0);
        const cA = ladoDo(a, ano, 1);
        // dias ja gravados como TRABALHO mandam de que lado ela esta
        if (cN > 0) { const L0 = Linha(); L0.add(1, gPar(a)); por(L0, '= 0', 'feriado-par#' + a.idx); }
        if (cA > 0) { const L1 = Linha(); L1.add(1, gPar(a)); por(L1, '= 1', 'feriado-par#' + a.idx); }
      });
    })();

    // =============================================================
    // regra 8: cobertura minima, com substituto entre cargos
    // =============================================================
    const exigencias = (ctx.cobertura || []).filter(c => idsCargo.has(c.cargo_id));
    // data de inicio da cobertura: no dia so vale o jogo em vigor
    const valeCob = R.coberturaVale ? R.coberturaVale(ctx.cobertura) : () => true;

    // -------------------------------------------------------------
    // COBERTURA NO DIA COM HORARIO ESPECIAL - a regra de tres passos
    // (a mesma de escala-regras.js; se mudar la, muda aqui).
    //   1. rotulo que aceita o turno do dia -> vale, e so ele
    //   2. nenhum aceita, mas o rotulo e de turno que ATRAVESSA O DIA
    //      (entra antes das 14:00 e sai depois das 21:00 - I e C):
    //      vale, cumprido no turno do dia
    //   3. nenhum dos dois: o cargo nao e exigido, a nao ser que o
    //      setor dele esteja marcado em "setores_abrem" nesse dia
    // -------------------------------------------------------------
    const ATRAVESSA_ATE = 14 * 60, ATRAVESSA_DE = 21 * 60;
    const atravessaODia = (cod) => {
      const t = turnoPor[cod];
      if (!t || !t.trabalha) return false;
      const i = R.inicioMin(t), f = R.fimMin(t);
      return i !== null && f !== null && i < ATRAVESSA_ATE && f > ATRAVESSA_DE;
    };
    const abreNoDia = {};
    (ctx.especiais || []).forEach(e => { abreNoDia[e.data] = new Set(e.setores_abrem || []); });

    // A mesma regra de tres passos serve aos dois tipos de dia:
    //  - turno unico: existe UM turno e ele vale para todo mundo.
    //  - fecha mais cedo COM turno de todos: quem nao e de setor que
    //    rodizia entra nesse turno, entao as exigencias de outro
    //    horario nao tem como ser cumpridas. Num dia que fecha 17:24
    //    nao existe turno da noite nem intermediario, e cobrar a
    //    Supervisao da Noite ali trava o modelo inteiro. O setor que
    //    rodizia fica de fora: la a cobertura do dia da semana vale
    //    inteira, porque as turmas continuam de pe.
    const umTurnoSoEm = {};
    Object.keys(especialDe).forEach(iso => { umTurnoSoEm[iso] = especialDe[iso]; });
    Object.keys(baseFechaCedo).forEach(iso => { umTurnoSoEm[iso] = baseFechaCedo[iso]; });

    const valeNoEspecial = {};          // iso -> Set de indices de exigencia
    Object.keys(umTurnoSoEm).forEach(iso => {
      const esp = umTurnoSoEm[iso], ds = dsCob(iso), ok = new Set();
      const porCargo = {};
      exigencias.forEach((c, ci) => {
        if (c.dia_semana !== ds) return;
        if (!valeCob(c, iso)) return;
        (porCargo[c.cargo_id] = porCargo[c.cargo_id] || []).push(ci);
      });
      Object.keys(porCargo).forEach(cid => {
        const lista = porCargo[cid];
        const diretos = lista.filter(ci => {
          const t = exigencias[ci].turnos;
          return !t || !t.length || t.indexOf(esp) >= 0;
        });
        if (diretos.length) { diretos.forEach(x => ok.add(x)); return; }
        const largos = lista.filter(ci => (exigencias[ci].turnos || []).some(atravessaODia));
        if (largos.length) { largos.forEach(x => ok.add(x)); return; }
        const st = (cargoPor[cid] || {}).setor_id;
        if (st && abreNoDia[iso] && abreNoDia[iso].has(st)) lista.forEach(x => ok.add(x));
      });
      valeNoEspecial[iso] = ok;
    });
    const exigeNoDia = (ci, iso) => valeCob(exigencias[ci], iso) && (
      umTurnoSoEm[iso] === undefined
      || (valeNoEspecial[iso] && valeNoEspecial[iso].has(ci)));
    const pessoasDoCargo = {};
    pessoas.forEach(p => { (pessoasDoCargo[p.cargo_id] = pessoasDoCargo[p.cargo_id] || []).push(p); });

    const aceitaDe = (c) => (cod) => {
      const t = turnoPor[cod];
      if (!t || !t.trabalha) return false;
      return (c.turnos && c.turnos.length) ? c.turnos.includes(cod) : true;
    };

    // ---- passo 1: cria os emprestimos (quem cobre quem) ----
    // emprestado[cargoDeOrigem][dia] = [{z, cod}]
    const emprestado = {};
    const porPessoaDia = {};            // 'idx|dia' -> [z]  (so 1 emprestimo por dia)
    const zDaExigencia = {};            // 'ci|dia'  -> [z]
    const qObriga = {};                 // 'idx|dia' -> [q]  (cobertura lancada a mao)

    // item 10: 'pessoaId|iso' -> turno pedido (ou null) para cada cargo
    // que ela cobre naquele dia. Uma cobertura e um emprestimo com nome
    // e data: entra na mesma maquinaria dos cargos_extra.
    const cobreCargo = {};          // 'cargoId|iso' -> [{pessoa_id, turno, coberto}]
    const saiuParaCobrir = {};      // 'pessoaId|iso' -> true
    const qFolgaDe = {};            // 'idx|dia' -> id de quem e coberto (cobertura "nas folgas")
    const coberturaNaFolga = [];    // mesmo cargo: [{cb, iso}] (ver "nas folgas de quem e coberto")
    const cargoDaPessoa = {};
    (ctx.pessoas || []).forEach(p => { cargoDaPessoa[p.id] = p.cargo_id; });
    (ctx.coberturas || []).forEach(cb => {
      if (cb.ativo === false || !cb.cargo_id) return;
      const de = cb.data_inicio > ctx.inicio ? cb.data_inicio : ctx.inicio;
      const ate = cb.data_fim < ctx.fim ? cb.data_fim : ctx.fim;
      if (de > ate) return;
      const naFolga = !!(cb.nas_folgas && cb.coberto_id);
      R.listaDeDatas(de, ate).forEach(iso => {
        if (cb.dias_semana && cb.dias_semana.length
            && cb.dias_semana.indexOf(R.diaSemana(iso)) < 0) return;
        // "Nas folgas de quem e coberto", no MESMO cargo (a Elinara,
        // caixa, nas folgas da Maria de Fatima e da Kamilla, 21/12/2026):
        // ela ja conta no cargo; o que falta e amarrar o dia dela a
        // folga da outra. Vai para a linha propria mais abaixo.
        if (naFolga && cargoDaPessoa[cb.funcionario_id] === cb.cargo_id) {
          coberturaNaFolga.push({ cb, iso });
          return;
        }
        saiuParaCobrir[cb.funcionario_id + '|' + iso] = true;
        (cobreCargo[cb.cargo_id + '|' + iso] = cobreCargo[cb.cargo_id + '|' + iso] || [])
          .push({ pessoa_id: cb.funcionario_id, turno: cb.turno || null,
                  coberto: naFolga ? cb.coberto_id : null });
      });
    });

    // Quem e coberto trabalha no dia d? Devolve o termo (var ou constante)
    // ou null quando o dia nao e folga de verdade: ferias, afastamento e
    // atestado nao sao "folga" - nesses dias quem cobre fica livre, e o
    // gerador acha gente pelo caminho de sempre.
    const pessoaPorIdG = {};
    (ctx.pessoas || []).forEach(p => { pessoaPorIdG[p.id] = p; });
    const cobertoTrabalha = (cobertoId, d) => {
      const iso = datas[d];
      const pb = pessoaPorIdG[cobertoId];
      if (!pb || R.afastadoEm(pb, iso)) return null;
      const b = porIdPessoa[cobertoId];
      if (b) return trab(b, d);
      if (fixo(cobertoId, iso) === null) return null;   // nao se sabe: nao amarra
      return { tipo: 'const', valor: trabalhaFixo(cobertoId, iso) ? 1 : 0 };
    };

    exigencias.forEach((c, ci) => {
      const aceitaBase = aceitaDe(c);
      const codsBase = trabalhaveis.filter(t => aceitaBase(t.codigo)).map(t => t.codigo);
      // No dia de horario especial a exigencia e cumprida NO TURNO DO
      // DIA, qualquer que fosse o turno dela: e isso que faz o numero
      // do chefe de bar (turno I) valer no M de 24/12.
      const aceitaEm = (iso) => ehEspecial(iso)
        ? ((cod) => cod === especialDe[iso]) : aceitaBase;
      const codsEm = (iso) => ehEspecial(iso) ? [especialDe[iso]] : codsBase;
      const aceita = aceitaBase, cods = codsBase;
      // Turno de pessoa nomeada (C, D, L) existe para UMA coisa: ser a
      // porta pela qual o substituto entra. Se a exigencia aceita um
      // deles, e so por ele que se cobre - o turno comum da lista
      // (o I da cozinheira chefe) e do DONO do posto.
      // Sem isto a porta nao tranca: liberar o I para as auxiliares da
      // noite, por causa do intermediario da sexta, deixava qualquer
      // uma delas assumir a chefia da cozinha, que e o contrario do
      // que o nome "cobertura da chefe" promete.
      // A cobertura lancada a mao fica de fora disto: la voce escolheu
      // a pessoa E o turno, nao e o modelo adivinhando.
      const nomeados = codsBase.filter(cod => (turnoPor[cod] || {}).especial);
      const codsSubBase = nomeados.length ? nomeados : codsBase;

      // ---- as coberturas lancadas a mao (item 10) ----
      datas.forEach((iso, d) => {
        if (dsCob(iso) !== c.dia_semana) return;
        if (!exigeNoDia(ci, iso)) return;
        const cods = codsEm(iso);
        (cobreCargo[c.cargo_id + '|' + iso] || []).forEach(x => {
          const a = porIdPessoa[x.pessoa_id];
          if (!a) return;                           // nao esta neste bloco de setores
          const lista = x.turno ? [x.turno] : cods;
          lista.forEach(cod => {
            if (cods.indexOf(cod) < 0) return;      // turno que a exigencia nao aceita
            const t = trabT(a, d, cod);
            // Dia marcado a mao NESTE turno tambem cobre: antes ele saia
            // daqui e o gerador achava a pessoa no cargo dela, enquanto a
            // tela a punha no posto coberto (o Victor no Almoco de 05/01,
            // marcado a mao, contava na Supervisao e nao na vaga da
            // Delymar - 23/12/2026). Dia marcado em outro turno ou de
            // folga: nao cobre, como antes.
            if (t.tipo === 'const' && t.valor !== 1) return;
            const z = `q${ci}_${d}_${a.idx}_${cod}`;
            bin.add(z);
            if (t.tipo === 'var') {
              const Lz = Linha(); Lz.add(1, z); Lz.add(-1, t.nome);
              por(Lz, '<= 0', 'q-trabalha');
            }
            (zDaExigencia[ci + '|' + d] = zDaExigencia[ci + '|' + d] || []).push(z);
            (porPessoaDia[a.idx + '|' + d] = porPessoaDia[a.idx + '|' + d] || []).push(z);
            (qObriga[a.idx + '|' + d] = qObriga[a.idx + '|' + d] || []).push(z);
            if (x.coberto) qFolgaDe[a.idx + '|' + d] = x.coberto;
            const ke = a.p.cargo_id + '|' + d;
            (emprestado[ke] = emprestado[ke] || []).push({ z, cod });
          });
        });
      });

      if (!c.cargos_extra || !c.cargos_extra.length) return;

      // Se o cadastro nomeou gente em extra_pessoas, so ela cobre este
      // posto. Sem isso o modelo pega quem sair mais barato - e o mais
      // barato nem sempre e quem tem experiencia para responder pelo
      // posto. Lista vazia = todo mundo do cargo, como era antes.
      const soEstes = (c.extra_pessoas && c.extra_pessoas.length)
        ? new Set(c.extra_pessoas) : null;

      datas.forEach((iso, d) => {
        if (dsCob(iso) !== c.dia_semana) return;
        if (!exigeNoDia(ci, iso)) return;
        // "Vale ate": depois da data o substituto deixa de cobrir (a
        // Andreia sai da Supervisao em 08/01, quando o Victor volta)
        if (c.extra_ate && iso > c.extra_ate) return;
        const cods = codsEm(iso);
        const nomeadosHoje = cods.filter(cod => (turnoPor[cod] || {}).especial);
        const codsSub = nomeadosHoje.length ? nomeadosHoje
          : (ehEspecial(iso) ? cods : codsSubBase);
        c.cargos_extra.forEach(origem => {
          (pessoasDoCargo[origem] || []).forEach(p => {
            if (soEstes && !soEstes.has(p.id)) return;
            const a = porIdPessoa[p.id];
            if (!a) return;                         // pessoa fixa o mes todo: nao empresta
            if (saiuParaCobrir[p.id + '|' + iso]) return;   // ja esta cobrindo outro cargo
            codsSub.forEach(cod => {
              const t = trabT(a, d, cod);
              // Dia marcado a mao neste turno tambem pode cobrir: a
              // Andreia no Almoco de 07/01, marcada a mao para a folga da
              // Anna Elise, nao contava para o gerador - a Supervisao
              // ficava vazia, a cobertura nomeada nao fechava e o bloco
              // todo caia na valvula de escape (23/12/2026). O modelo
              // ainda decide se naquele dia ela esta aqui ou no cargo dela.
              if (t.tipo === 'const' && t.valor !== 1) return;
              const z = `z${ci}_${d}_${a.idx}_${cod}`;
              bin.add(z);
              // z <= x : so cobre se estiver mesmo trabalhando nesse turno
              if (t.tipo === 'var') {
                const Lz = Linha(); Lz.add(1, z); Lz.add(-1, t.nome);
                por(Lz, '<= 0', 'z-trabalha');
              }
              (zDaExigencia[ci + '|' + d] = zDaExigencia[ci + '|' + d] || []).push(z);
              // Acumula: ela responde por este posto SEM sair do dela -
              // nao desconta do cargo de origem e nao ocupa a vaga de
              // "um posto por dia". E o caso da recepcionista que
              // responde pela supervisao sem deixar a recepcao.
              if (c.extra_acumula) return;
              (porPessoaDia[a.idx + '|' + d] = porPessoaDia[a.idx + '|' + d] || []).push(z);
              const ke = origem + '|' + d;
              (emprestado[ke] = emprestado[ke] || []).push({ z, cod });
            });
          });
        });
      });
    });

    // Cobertura lancada a mao nao e opcao, e decisao: no dia em que ela
    // esta cobrindo, se trabalha ela esta no posto que voce escolheu, e
    // nao no cargo dela. soma(q) = trabalha. Se folgar, nada acontece.
    Object.keys(qObriga).forEach(k => {
      const idx = Number(k.split('|')[0]);
      const d = Number(k.split('|')[1]);
      const a = ativos[idx];
      if (!a) return;
      const t = trab(a, d);
      // dia de folga marcado a mao: nao ha o que cobrir. Dia de trabalho
      // marcado a mao no turno da cobertura (so ai existe q, ver acima):
      // vale a mesma conta, com "trabalha" = 1.
      if (t.tipo === 'const' && t.valor !== 1) return;
      const L = Linha();
      qObriga[k].forEach(z => L.add(1, z));
      // "Nas folgas de quem e coberto", em OUTRO cargo: cobre o posto
      // exatamente nos dias em que a outra folga, e no resto fica no
      // dela.  soma(q) = 1 - (coberto trabalha)
      if (k in qFolgaDe) {
        const wb = cobertoTrabalha(qFolgaDe[k], d);
        if (!wb) { por(L, '= 0', 'cobertura-manual#' + idx); return; }
        const c0 = poe(L, 1, wb);
        por(L, '= ' + (1 - c0), 'cobre-folga#' + idx);
        return;
      }
      const c1 = poe(L, -1, t);
      por(L, '= ' + (-c1), 'cobertura-manual#' + idx);
    });

    // "Nas folgas de quem e coberto", no MESMO cargo: no dia em que a
    // outra folga, quem cobre trabalha - no turno escolhido na cobertura
    // (ou em qualquer um dela, se ficou "qualquer turno"). Nos outros
    // dias ela fica livre para o gerador usar onde faltar.
    //   soma(x no turno) + (coberto trabalha) >= 1
    // Cede (CEDE) quando nao da: ferias de quem cobre, limite de dias.
    coberturaNaFolga.forEach(({ cb, iso }) => {
      const a = porIdPessoa[cb.funcionario_id];
      if (!a) return;                             // fora deste bloco ou parada
      const d = datas.indexOf(iso);
      if (d < 0) return;
      const wb = cobertoTrabalha(cb.coberto_id, d);
      if (!wb) return;
      let cods = cb.turno ? [cb.turno]
        : a.turnos.filter(t => t.trabalha).map(t => t.codigo);
      // no dia de horario especial o turno da cobertura pode nem existir
      if (ehEspecial(iso)) cods = [especialDe[iso]];
      else if (baseFechaCedo[iso] && cods.indexOf(baseFechaCedo[iso]) < 0)
        cods = cods.concat([baseFechaCedo[iso]]);
      const L = Linha(); let c0 = 0;
      [...new Set(cods)].forEach(cod => { c0 += poe(L, 1, trabT(a, d, cod)); });
      const temVar = L.corpo().length > 0;
      // ela nao tem como entrar neste dia (ja decidido, setor fechado):
      // nao obriga a OUTRA a trabalhar por causa disso
      if (!temVar && c0 === 0) return;
      c0 += poe(L, 1, wb);
      por(L, '>= ' + (1 - c0), 'cobre-folga#' + a.idx);
    });

    // ninguem cobre dois postos no mesmo dia
    Object.keys(porPessoaDia).forEach(k => {
      const L = Linha();
      porPessoaDia[k].forEach(z => L.add(1, z));
      if (porPessoaDia[k].length > 1) por(L, '<= 1', 'z-um-por-dia');
    });

    // ---- passo 2: a conta da cobertura, ja descontando quem saiu ----
    const diarias = [];
    const buracoDoCargo = {};           // 'cargo|dia' -> [s]
    exigencias.forEach((c, ci) => {
      const aceitaBase = aceitaDe(c);
      const codsBase = trabalhaveis.filter(t => aceitaBase(t.codigo)).map(t => t.codigo);

      datas.forEach((iso, d) => {
        if (dsCob(iso) !== c.dia_semana) return;
        // Setor fechado neste dia: nao se cobra nada dele, nem a
        // cobertura nomeada. Sem isto a cobertura do caixa do Delivery
        // travava em 25/12, num dia em que o setor nem abre.
        if (setorForaNoDia(c.cargo_id, iso)) return;
        // Dia de horario especial: a exigencia que vale e decidida pela
        // regra de tres passos, e e cumprida NO TURNO DO DIA.
        if (!exigeNoDia(ci, iso)) return;
        const umSo = (especialDe[iso] !== undefined) ? especialDe[iso]
          : (baseFechaCedo[iso] !== undefined ? baseFechaCedo[iso] : undefined);
        const aceita = umSo !== undefined ? ((cod) => cod === umSo) : aceitaBase;
        const cods = umSo !== undefined ? [umSo] : codsBase;

        // numeros DAQUELE dia: o cadastro do dia especial pode pedir
        // menos (ou mais) gente que a cobertura normal do dia da semana
        const nums = minMaxNoDia(iso, c);
        const mnDia = nums.minimo;

        const L = Linha(); let c0 = 0;

        // gente do proprio cargo neste turno
        (pessoasDoCargo[c.cargo_id] || []).forEach(p => {
          const a = porIdPessoa[p.id];
          if (!a) { c0 += aceita(fixo(p.id, iso)) ? 1 : 0; return; }
          cods.forEach(cod => { c0 += poe(L, 1, trabT(a, d, cod)); });
        });
        // mais quem vem de outra unidade cobrir este cargo hoje (ja
        // decidido na escala da casa dela)
        const deFora = (visitaEm[c.cargo_id + '|' + iso] || []).filter(cod => aceita(cod)).length;
        c0 += deFora;

        // menos quem do meu cargo foi emprestado para outro posto hoje
        (emprestado[c.cargo_id + '|' + d] || []).forEach(e => {
          if (aceita(e.cod)) L.add(-1, e.z);
        });

        // mais os substitutos que vieram cobrir aqui
        (zDaExigencia[ci + '|' + d] || []).forEach(z => L.add(1, z));

        // o substituto so ocupa a vaga que o dono deixou:
        // soma(substitutos) + soma(donos que atendem ESTA exigencia) <= minimo
        //
        // Conta so os donos nos turnos desta exigencia, nao os do cargo
        // inteiro. Um cargo partido por turno (supervisao manha x noite)
        // tem uma vaga em cada: quem esta na noite nao tapa o buraco da
        // manha, e antes disso bastava ele estar trabalhando para o
        // substituto nunca entrar.
        if (c.extra_so_na_folga !== false && (zDaExigencia[ci + '|' + d] || []).length) {
          const Lv = Linha(); let cv = 0;
          (zDaExigencia[ci + '|' + d]).forEach(z => Lv.add(1, z));
          (pessoasDoCargo[c.cargo_id] || []).forEach(p => {
            const a = porIdPessoa[p.id];
            if (!a) { cv += aceita(fixo(p.id, iso)) ? 1 : 0; return; }
            cods.forEach(cod => { cv += poe(Lv, 1, trabT(a, d, cod)); });
          });
          // ...menos os donos que hoje estao emprestados para outro posto.
          // Quem saiu nao ocupa a propria vaga: sem isso, uma cobertura
          // obrigatoria (o Victor no Despacho) deixava o cargo de origem
          // sem solucao, porque ele contava nos dois lugares.
          (emprestado[c.cargo_id + '|' + d] || []).forEach(e => {
            if (aceita(e.cod)) Lv.add(-1, e.z);
          });
          // A conta so vale no dia em que o substituto entra. Sem a chave
          // `zy`, ela tambem limitava os DONOS ao minimo: no Parque 10 o
          // Atendente de Delivery (minimo 0 na quarta) nao podia trabalhar
          // na quarta, e na semana com o 25/12 fechado faltava vaga para
          // os 5 dias da 5x2 (11/12/2026).
          //   zy = 0: nenhum substituto neste dia; os donos ficam livres
          //   zy = 1: substituto entrou; donos + substitutos <= minimo
          const zs = zDaExigencia[ci + '|' + d];
          const zy = `zy${ci}_${d}`; bin.add(zy);
          const Lz = Linha();
          zs.forEach(z => Lz.add(1, z));
          Lz.add(-zs.length, zy);
          por(Lz, '<= 0', 'z-so-na-folga');
          const GRANDE = 99;
          Lv.add(GRANDE, zy);
          por(Lv, '<= ' + ((c.minimo || 0) - cv - deFora + GRANDE), 'z-so-na-folga');
        }

        // Quando o cadastro NOMEIA quem cobre este posto, isso e uma
        // ordem: no dia em que o dono sai, quem foi nomeada cobre - e
        // por isso nao pode folgar nesse dia. Antes disto o modelo so
        // tinha o preco da diaria como incentivo, entao as duas podiam
        // folgar juntas e o posto ficava para o diarista.
        //
        // A linha vai ANTES do `s`: e a mesma conta da cobertura, sem a
        // saida pela diaria. So cede na valvula de escape, e com o peso
        // mais alto de todos - se ceder, e porque a pessoa nomeada nao
        // existe naquele dia (ferias, afastamento), e ai o aviso diz.
        if (c.extra_pessoas && c.extra_pessoas.length) {
          por(L, '>= ' + ((c.minimo || 0) - c0), 'cobertura-nomeada');
        }

        // Uma diarista contratada para um turno e a MESMA pessoa que
        // conta no total do dia: sem isto o modelo pagava duas diarias
        // por um buraco so - uma na "Turma A" e outra no "Total do
        // dia". So vale para a exigencia que DIZ o turno: a do total
        // nao diz em que horario a diarista entra, entao ela nao tapa
        // o buraco de um turno certo.
        exigencias.forEach((o, oi) => {
          if (oi === ci) return;
          if (o.cargo_id !== c.cargo_id || o.dia_semana !== c.dia_semana) return;
          if (!o.turnos || !o.turnos.length) return;
          if (!exigeNoDia(oi, iso)) return;        // irmao que hoje nem e cobrado
          if (!o.turnos.every(cod => aceitaBase(cod))) return;
          L.add(1, `s${oi}_${d}`);
        });

        const s = `s${ci}_${d}`;
        ger.add(s);
        L.add(1, s);
        (buracoDoCargo[c.cargo_id + '|' + d] = buracoDoCargo[c.cargo_id + '|' + d] || []).push(s);
        diarias.push({
          nome: s, data: iso, cargo_id: c.cargo_id,
          cargo: (cargoPor[c.cargo_id] || {}).nome || '?',
          rotulo: c.rotulo, turnos: c.turnos, minimo: mnDia,
        });
        por(L, '>= ' + (mnDia - c0), 'cobertura');

        // ---- furo empilhado no mesmo turno custa mais ----
        // em1 >= s - 1 e em2 >= s - 2: o 1o furo nao paga nada aqui, o
        // 2o paga um degrau e do 3o em diante dois. Custo crescente
        // faz o gerador preferir 1 diaria em cada dia a 4 num dia so.
        for (let k = 1; k <= Math.min(2, mnDia - 1); k++) {
          const em = `em${k}_${ci}_${d}`;
          cont.add(em); obj.add(PESO.empilha, em);
          const Le = Linha();
          Le.add(1, s); Le.add(-1, em);
          por(Le, '<= ' + k, 'empilha');
        }

        // ---- ideal: o alvo, acima do minimo ----
        // O minimo e o piso: abaixo dele abre diaria. O ideal e onde a
        // casa quer estar. Ficar entre os dois nao e buraco - custa no
        // objetivo e sai no relatorio, mas nao chama ninguem de fora.
        // Por isso a folga do ideal pesa menos que uma diaria.
        const idl = (c.ideal === null || c.ideal === undefined || c.ideal === '')
          ? null : Math.min(Math.max(Number(c.ideal), mnDia),
                            nums.maximo === null ? Infinity : nums.maximo);
        if (idl !== null && idl > mnDia) {
          const Li = Linha(); let ci0 = 0;
          (pessoasDoCargo[c.cargo_id] || []).forEach(p => {
            const a = porIdPessoa[p.id];
            if (!a) { ci0 += aceita(fixo(p.id, iso)) ? 1 : 0; return; }
            cods.forEach(cod => { ci0 += poe(Li, 1, trabT(a, d, cod)); });
          });
          (emprestado[c.cargo_id + '|' + d] || []).forEach(e => {
            if (aceita(e.cod)) Li.add(-1, e.z);
          });
          (zDaExigencia[ci + '|' + d] || []).forEach(z => Li.add(1, z));
          const fi = `id${ci}_${d}`;
          ger.add(fi); obj.add(PESO.ideal, fi);
          Li.add(1, fi);
          por(Li, '>= ' + (idl - ci0), 'ideal');
        }

        // ---- teto: quanta gente o cargo aceita neste dia ----
        // RESTRICAO, nao preferencia (decisao de 09/12/2026). Antes era
        // solta: passar do teto custava caro e o gerador passava quando
        // o resto apertava - foi assim que sairam 7 cumins num sabado
        // de 6 e 5 garcons numa quinta de 4. Agora ele nao passa.
        // Se nao existir escala NENHUMA respeitando o teto, a familia
        // 'teto' esta na lista do CEDE: o modelo afrouxa o minimo
        // possivel e a tela diz onde e quanto, em vez de ceder calado.
        const teto = nums.maximo;
        if (teto !== null) {
          const Lt = Linha(); let ct = 0;
          (pessoasDoCargo[c.cargo_id] || []).forEach(p => {
            const a = porIdPessoa[p.id];
            if (!a) { ct += aceita(fixo(p.id, iso)) ? 1 : 0; return; }
            cods.forEach(cod => { ct += poe(Lt, 1, trabT(a, d, cod)); });
          });
          (emprestado[c.cargo_id + '|' + d] || []).forEach(e => {
            if (aceita(e.cod)) Lt.add(-1, e.z);
          });
          (zDaExigencia[ci + '|' + d] || []).forEach(z => Lt.add(1, z));
          por(Lt, '<= ' + (teto - ct), 'teto');
        }
      });
    });

    // ---- o primeiro buraco do cargo no dia custa 1; os outros, 10 ----
    // Assim o gerador espalha os furos em vez de deixar um setor
    // inteiro sem ninguem num dia.
    Object.keys(buracoDoCargo).forEach(k => {
      const ss = buracoDoCargo[k];
      const h1 = 'h1_' + k.replace(/[^A-Za-z0-9]/g, '');
      const h2 = 'h2_' + k.replace(/[^A-Za-z0-9]/g, '');
      bin.add(h1); ger.add(h2);
      // Nem todo buraco doi igual. Faltar supervisor e faltar copeiro
      // custavam o mesmo, entao o gerador trocava um pelo outro sem
      // pensar - e nunca tirava a recepcionista da recepcao para
      // responder pela supervisao, porque os dois buracos empatavam.
      // peso_diaria do cargo (1 = normal) desempata.
      const g = cargoPor[k.split('|')[0]] || {};
      const peso = Math.max(1, Number(g.peso_diaria) || 1);
      // regra 13: em feriado o buraco custa mais caro
      const extra = ehFeriado[datas[Number(k.split('|')[1])]] ? PESO.feriado : 0;
      obj.add(PESO.diaria * peso + extra, h1);
      obj.add(PESO.diaria2 * peso + extra, h2);
      const L = Linha();
      ss.forEach(x => L.add(1, x));
      L.add(-1, h1); L.add(-1, h2);
      por(L, '<= 0', 'buraco');
    });

    // =============================================================
    // texto final
    // =============================================================
    const lp = [];
    lp.push('Minimize');
    const co = obj.corpo();
    lp.push(' obj: ' + (co.length ? co.join('\n   ') : '0 zzz'));
    lp.push('Subject To');
    restr.forEach(r => lp.push(' ' + r));
    lp.push('Bounds');
    if (!co.length) lp.push(' zzz = 0');
    ger.forEach(g => lp.push(' 0 <= ' + g + ' <= 99'));
    cont.forEach(c => lp.push(' 0 <= ' + c + ' <= 99'));
    if (bin.size) { lp.push('Binary'); bin.forEach(b => lp.push(' ' + b)); }
    if (ger.size) { lp.push('General'); ger.forEach(g => lp.push(' ' + g)); }
    lp.push('End');

    return {
      setor_id: setorIds.length === 1 ? setorIds[0] : setorIds,
      lp: lp.join('\n'),
      ativos, parados, datas, diarias, fixo, estrut, travadas,
      // limites de cada variavel, para o diagnostico conferir se alguma
      // restricao e impossivel sozinha em vez de chutar a causa
      topo: { bin: [...bin], ger: [...ger], cont: [...cont] },
      nVars: bin.size + ger.size + cont.size,
      nRestr: restr.length,
      vx, vw,
    };
  }

  // turno que a pessoa mais faz (para penalizar a troca)
  function turnoDeCostume(a, ctx) {
    if (a.p.turno_fixo) return a.p.turno_fixo;
    const conta = {};
    Object.keys(ctx.fixos || {}).forEach(k => {
      const corte = k.lastIndexOf('|');
      if (k.slice(0, corte) !== a.p.id) return;
      const cod = ctx.fixos[k];
      if (a.turnos.some(t => t.codigo === cod)) conta[cod] = (conta[cod] || 0) + 1;
    });
    const ord = Object.keys(conta).sort((x, y) => conta[y] - conta[x]);
    if (ord.length) return ord[0];
    // O turno padrao da ficha e o costume dela. Sem esta linha, liberar
    // um segundo turno (a auxiliar da noite que tambem faz o
    // intermediario) apagava o costume: a pessoa ficava sem turno de
    // referencia e o gerador podia troca-la de horario de graca.
    if (a.p.turno_padrao && a.turnos.some(t => t.codigo === a.p.turno_padrao)) {
      return a.p.turno_padrao;
    }
    return a.turnos.length === 1 ? a.turnos[0].codigo : null;
  }

  // ---------------------------------------------------------------
  // le a solucao do HiGHS
  // ---------------------------------------------------------------
  function lerSolucao(sol, modelo) {
    const col = (sol && sol.Columns) || {};
    const val = (n) => { const c = col[n]; return c ? Math.round(c.Primal || 0) : 0; };

    const dias = {}, faltas = [];
    modelo.ativos.forEach(a => {
      modelo.datas.forEach((iso, d) => {
        if (modelo.fixo(a.p.id, iso)) return;        // dia ja decidido: nao mexe
        let cod = null;
        a.turnos.forEach(t => { if (val(modelo.vx(a.idx, d, t.codigo))) cod = t.codigo; });
        dias[a.p.id + '|' + iso] = cod || 'F';
      });
    });
    modelo.diarias.forEach(x => {
      const n = val(x.nome);
      if (n > 0) faltas.push(Object.assign({}, x, { faltam: n }));
    });
    return { dias, faltas };
  }

  // ---------------------------------------------------------------
  // HiGHS roda num Worker: um processo a parte, para a tela nao
  // congelar enquanto ele pensa. O codigo do Worker vai inteiro aqui
  // dentro (nao da para ter outro arquivo .js no GitHub Pages sem
  // complicar o deploy).
  // ---------------------------------------------------------------
  const FONTE_WORKER = `
var CDN = '${CDN}';
importScripts(CDN + 'highs.js');
var pronto = Module({ locateFile: function (f) { return CDN + f; },
                      print: function () {}, printErr: function () {} });
onmessage = function (ev) {
  var d = ev.data;
  pronto.then(function (h) {
    var t0 = Date.now();
    var sol = h.solve(d.lp, {
      time_limit: d.segundos, presolve: 'on', mip_rel_gap: d.folga,
    });
    var liga = {};
    for (var n in sol.Columns) {
      var v = Math.round(sol.Columns[n].Primal || 0);
      if (v) liga[n] = v;
    }
    postMessage({ id: d.id, status: sol.Status, obj: sol.ObjectiveValue,
                  ms: Date.now() - t0, liga: liga });
  }).catch(function (e) {
    postMessage({ id: d.id, erro: String(e && e.message || e) });
  });
};`;

  let _worker = null, _seq = 0;
  function worker() {
    if (_worker) return _worker;
    const url = URL.createObjectURL(new Blob([FONTE_WORKER], { type: 'text/javascript' }));
    _worker = new Worker(url);
    return _worker;
  }
  function fecharWorker() {
    if (_worker) { _worker.terminate(); _worker = null; }
  }

  // resolve um modelo; devolve { Columns } no formato que lerSolucao espera
  function resolver(lp, segundos, folga) {
    return new Promise((ok, erro) => {
      let w;
      try { w = worker(); } catch (e) { erro(new Error('nao consegui abrir o resolvedor: ' + e.message)); return; }
      const id = ++_seq;
      const aoReceber = (ev) => {
        if (!ev.data || ev.data.id !== id) return;
        w.removeEventListener('message', aoReceber);
        w.removeEventListener('error', aoFalhar);
        if (ev.data.erro) { erro(new Error(ev.data.erro)); return; }
        const Columns = {};
        Object.keys(ev.data.liga).forEach(n => { Columns[n] = { Primal: ev.data.liga[n] }; });
        ok({ Status: ev.data.status, ObjectiveValue: ev.data.obj, ms: ev.data.ms, Columns });
      };
      const aoFalhar = () => {
        w.removeEventListener('message', aoReceber);
        w.removeEventListener('error', aoFalhar);
        fecharWorker();
        erro(new Error('o resolvedor nao carregou; o site precisa de internet'));
      };
      w.addEventListener('message', aoReceber);
      w.addEventListener('error', aoFalhar);
      w.postMessage({ id, lp, segundos: segundos || 20, folga: folga == null ? 0.001 : folga });
    });
  }


  // =================================================================
  // POR QUE NAO FECHOU
  //
  // Quando o solver devolve "infeasible", a tela antes chutava: listava
  // quem tinha turno fixo, lista de turnos ou dias de folga e mandava o
  // usuario conferir. Citava campos que muitas vezes ninguem tinha
  // preenchido, e por isso cada geracao parecia acusar uma coisa nova.
  //
  // Agora a gente procura de verdade: remonta o LP sem UMA familia de
  // regras por vez e resolve de novo. A familia cuja ausencia torna o
  // modelo viavel e a que esta travando. Achada a familia, repete o
  // teste pessoa por pessoa dentro dela, para dizer de quem e o aperto.
  //
  // So roda no caminho de erro, e cada bloco leva decimos de segundo.
  // =================================================================

  // o mesmo modelo, em texto LP, podendo deixar familias de fora.
  // So interessa se FECHA, entao o objetivo vai zerado.
  function lpSem(m, foraFam, foraLinha) {
    const fam = new Set(foraFam || []);
    const linha = foraLinha || (() => false);
    const L = ['Minimize', ' obj: 0 zzz', 'Subject To'];
    (m.estrut || []).forEach((r, i) => {
      if (fam.has(String(r.marca || '').split('#')[0])) return;
      if (linha(r)) return;
      const t = r.termos.map(([c, n]) => (c < 0 ? '- ' : '+ ') + Math.abs(c) + ' ' + n).join(' ');
      L.push(` c${i}: ${t} ${r.sinal} ${r.rhs}`);
    });
    L.push('Bounds', ' zzz = 0');
    (m.topo.ger || []).forEach(g => L.push(' 0 <= ' + g + ' <= 99'));
    (m.topo.cont || []).forEach(c => L.push(' 0 <= ' + c + ' <= 99'));
    if ((m.topo.bin || []).length) { L.push('Binary'); (m.topo.bin).forEach(b => L.push(' ' + b)); }
    if ((m.topo.ger || []).length) { L.push('General'); (m.topo.ger).forEach(g => L.push(' ' + g)); }
    L.push('End');
    return L.join('\n');
  }

  // ---------------------------------------------------------------
  // Valvula de escape: o MESMO modelo, mas com as regras que podem
  // ceder trocadas por "pode ceder, e paga caro". Serve para um bloco
  // nunca mais voltar vazio. Em vez de "nao fechou" sai uma escala de
  // verdade, com o aviso de qual regra teve de ceder e com quem.
  //
  // Os pesos ficam todos ACIMA do custo de uma diaria (1000) e da
  // segunda diaria do mesmo posto (10000): o resolvedor so cede
  // quando nao existe nenhum outro caminho. O que nao esta nesta
  // lista nao cede nunca - sao as contas que definem o modelo (w,
  // par, z, cobertura do "Quem cobre quem") e a cobertura minima, que
  // ja e solta por natureza, virando diaria.
  // ---------------------------------------------------------------
  const CEDE = {
    'cobertura-nomeada': 60000,
    // "Quem cobre quem" nas folgas de alguem da mesma unidade: so cede
    // quando nao cabe (quem cobre ja esta no limite de dias)
    'cobre-folga': 55000,
    // A turma fechada e ordem de quem monta a escala, nao preferencia:
    // so cede se nao existir escala nenhuma com ela em pe, e aí a tela
    // diz quantas vezes e com quem. Fica abaixo da cobertura nomeada e
    // acima de todo o resto.
    'turma-fechada': 50000,
    'semana': 40000, 'semana-parcial': 40000,
    'seguidos': 20000,
    'feriado-par': 45000,
    'folga-permitida': 15000, 'turno-fixo': 15000,
    // o piso de dias na semana e a carga pesada NAO estao aqui de
    // proposito: as duas sao peso no objetivo (pisoSemana = 250 e
    // cargaPesada = 500), para caberem na ordem que o Wagner deu -
    // abaixo do descanso de 11h, que e o que uma restricao dura nao
    // deixaria acontecer.
    // O maximo de gente no dia e restricao desde 09/12/2026. Cede
    // alto: so quando nao existe escala nenhuma com ele em pe, e ai a
    // tela diz em que dia e por quanto passou.
    'teto': 48000,
    // "todo turno do jantar trabalha 24 e 25": ordem de quem monta a
    // escala, nao preferencia. Cede so se nao existir escala nenhuma
    // com ela em pe - e ai a tela diz quem ficou de fora.
    'convocada': 50000,
    // folga fixa em rodizio (estoque), 1 domingo de folga por mes e
    // folgas emendadas "obrigatorio" da ficha: ordens de quem monta a
    // escala. So cedem se nao houver escala nenhuma com elas em pe.
    'rodizio': 40000,
    'domingo': 30000,
    // no maximo 1 domingo de folga em 4: cede antes do "pelo menos 1"
    // (domingo, acima). A regra continua trabalhar 3 e folgar 1; isto so
    // decide QUEM cede quando nao existe escala sem ceder.
    'domingo-teto': 25000,
    // garcom e cumim nao folgam dois sabados (ou dois domingos) seguidos:
    // "se possivel" - e a primeira a ceder
    'fim-de-semana': 10000,
    'folga-emendada': 15000,
    // cobertura "sempre" em outra unidade (a Jessica nas folgas do Victor)
    'outra-unidade': 40000,
  };

  // `tirar(r, i)` opcional: linhas a jogar fora de vez. Serve para a
  // segunda rodada - sabendo QUAIS linhas tiveram de quebrar, o modelo
  // volta ao tamanho original sem elas, e o resolvedor gasta os
  // segundos dele melhorando a escala em vez de carregar centenas de
  // variaveis de folga que ja nao servem para nada.
  // `soFolgas`: troca o objetivo por "quebre o menos possivel". A
  // rodada que procura ONDE ceder nao precisa pensar em diaria, folga
  // colada nem troca de turno - esse modelo e muito mais facil e acha
  // o menor estrago de verdade. Quem otimiza a escala e a rodada
  // seguinte, ja sem essas linhas.
  function lpFrouxo(m, pesos, tirar, soFolgas) {
    const P = pesos || CEDE;
    const fora = tirar || (() => false);
    const corte = m.lp.indexOf('\nSubject To');
    const objetivo = m.lp.slice(m.lp.indexOf('\n') + 1, corte);
    const corpo = [], extras = [], folgas = [];
    (m.estrut || []).forEach((r, i) => {
      const marca = String(r.marca || '');
      const fam = marca.split('#')[0];
      if (fora(r, i)) return;
      const t = r.termos.map(([c, n]) => (c < 0 ? '- ' : '+ ') + Math.abs(c) + ' ' + n).join(' ');
      if (!(fam in P)) { corpo.push(` c${i}: ${t} ${r.sinal} ${r.rhs}`); return; }
      const v = 'cede' + i;
      folgas.push({ nome: v, marca, familia: fam, linha: i });
      extras.push(' + ' + P[fam] + ' ' + v);
      if (r.sinal === '=') {
        corpo.push(` c${i}a: ${t} + 1 ${v} >= ${r.rhs}`);
        corpo.push(` c${i}b: ${t} - 1 ${v} <= ${r.rhs}`);
      } else if (r.sinal === '>=') {
        corpo.push(` c${i}: ${t} + 1 ${v} >= ${r.rhs}`);
      } else {
        corpo.push(` c${i}: ${t} - 1 ${v} <= ${r.rhs}`);
      }
    });
    const L = ['Minimize', soFolgas
      ? ' obj: ' + (extras.length ? extras.join('').replace(/^ \+ /, '') : '0 zzz')
      : objetivo + extras.join('')];
    L.push('Subject To');
    corpo.forEach(x => L.push(x));
    L.push('Bounds');
    if (/obj:\s*0 zzz/.test(soFolgas ? L[1] : objetivo)) L.push(' zzz = 0');
    (m.topo.ger || []).forEach(g => L.push(' 0 <= ' + g + ' <= 99'));
    (m.topo.cont || []).forEach(c => L.push(' 0 <= ' + c + ' <= 99'));
    folgas.forEach(f => L.push(' 0 <= ' + f.nome + ' <= 99'));
    if ((m.topo.bin || []).length) { L.push('Binary'); m.topo.bin.forEach(b => L.push(' ' + b)); }
    const gerais = (m.topo.ger || []).concat(folgas.map(f => f.nome));
    if (gerais.length) { L.push('General'); gerais.forEach(g => L.push(' ' + g)); }
    L.push('End');
    return { lp: L.join('\n'), folgas };
  }

  // quem cedeu, e quantas vezes: { familia: { vezes, pessoas: {nome: n} } }
  // indices das linhas que tiveram de quebrar na rodada frouxa
  function linhasQuebradas(frouxo, sol) {
    const fora = new Set();
    (frouxo.folgas || []).forEach(f => {
      if (Math.round(((sol.Columns || {})[f.nome] || {}).Primal || 0) > 0) fora.add(f.linha);
    });
    return fora;
  }

  function quemCedeu(frouxo, sol, m) {
    const nomes = {};
    (m.ativos || []).forEach(a => { nomes[a.idx] = (a.p && a.p.nome) || a.nome; });
    const fora = {};
    (frouxo.folgas || []).forEach(f => {
      const v = Math.round(((sol.Columns || {})[f.nome] || {}).Primal || 0);
      if (v <= 0) return;
      const id = f.marca.split('#')[1];
      const quem = (id !== undefined && nomes[Number(id)]) || null;
      const e = fora[f.familia] = fora[f.familia] || { vezes: 0, pessoas: {} };
      e.vezes += v;
      if (quem) e.pessoas[quem] = (e.pessoas[quem] || 0) + v;
    });
    return fora;
  }


  const fecha = (st) => !/infeasible/i.test(st || '');

  // familias que vale testar primeiro: as que costumam travar de verdade
  const ORDEM = ['fim-de-semana', 'cobertura-nomeada', 'cobre-folga', 'convocada', 'teto', 'feriado-par', '12x36', 'turma-fechada',
                 'carrega-mesa', 'semana', 'folga-colada', 'folga-permitida', 'domingo-justo',
                 'cobertura-manual', 'z-so-na-folga', 'turno-fixo',
                 'seguidos', 'par', 'piso-semana', 'semana-parcial',
                 'rodizio', 'domingo', 'domingo-teto', 'folga-emendada', 'outra-unidade'];

  // Devolve { familia, idx[] } ou null se nem tirando uma familia inteira fecha.
  async function porQueNaoFecha(m, segundos) {
    const t = Math.max(3, Math.min(10, segundos || 5));
    const todas = [...new Set((m.estrut || []).map(r => String(r.marca || '').split('#')[0]))]
      .filter(f => f);
    const fams = ORDEM.filter(f => todas.indexOf(f) >= 0)
      .concat(todas.filter(f => ORDEM.indexOf(f) < 0));

    for (const f of fams) {
      let r;
      try { r = await resolver(lpSem(m, [f]), t); } catch (e) { return null; }
      if (!fecha(r.Status)) continue;

      // achou a familia: de quem sao as linhas que apertam?
      const idxs = [...new Set((m.estrut || [])
        .filter(x => String(x.marca || '').split('#')[0] === f)
        .map(x => String(x.marca || '').split('#')[1])
        .filter(x => x !== undefined))];
      const presos = [];
      for (const id of idxs) {
        let r2;
        try {
          r2 = await resolver(lpSem(m, [], x => String(x.marca || '') === f + '#' + id), t);
        } catch (e) { break; }
        if (fecha(r2.Status)) presos.push(Number(id));
      }
      return { familia: f, idx: presos };
    }
    return null;
  }

  return { montar, lerSolucao, resolver, fecharWorker, porQueNaoFecha,
           lpFrouxo, quemCedeu, linhasQuebradas, CEDE, PESO };
})();
