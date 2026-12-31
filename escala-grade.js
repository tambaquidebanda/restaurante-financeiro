/* ===================================================================
   GRADE DO MES - Tambaqui de Banda

   Linhas = pessoas (agrupadas por setor e cargo), colunas = dias.
   Toda alteracao salva na hora em escala_dias e roda o validador de
   escala-regras.js, o mesmo que o gerador vai usar.

   Depende do escala.js: sb, esc, toast, modal, fecharModal, pintar,
   unidadeAtual, EQUIPE, CARGOS, SETORES, TURNOS, COBERTURA, FERIADOS,
   cargoDe, setorDe, turnoDe, ehAdmin, garantirSessao, dataBR, DIAS.
   =================================================================== */

let gradeIni = null, gradeFim = null;     // janela aberta (AAAA-MM-DD)
let gradeVersao = null;                   // linha de escala_versoes
let listaVersoes = [];                    // todas as escalas da unidade, para a lista de cima
let GRADE = {};                           // 'pessoaId|AAAA-MM-DD' -> codigo
let PREFIXO = {};                         // dias do mes anterior, so leitura
let gradeDiag = null;                     // resultado do validador
let pincel = null;                        // codigo que o clique pinta
let IMPORTADOS = {};                      // dias fixos da escala anterior, so leitura
// Os quadradinhos que o USUARIO marcou, nao o gerador. O banco ja
// guardava isso em escala_dias.origem e a tela jogava fora. Serve para
// o "Refazer" poder respeitar a semana montada a mao sem travar o
// periodo inteiro por data.
let MANUAIS = new Set();                  // 'pessoaId|AAAA-MM-DD'
// Dias com cadeado (escala_dias.travado): o gerador e as sugestoes nunca
// mudam. A mao ainda se muda, depois de confirmar. Diferente do MANUAIS:
// o cadeado vale mesmo num dia que o gerador fez, e mesmo quando o
// "Nao mexer no que eu marquei a mao" esta desligado.
let TRAVADOS = new Set();                 // 'pessoaId|AAAA-MM-DD'
// false enquanto a coluna escala_dias.travado nao existir no banco
// (SQL_ESCALA_CADEADO.sql ainda nao rodado): a tela funciona sem cadeado.
let TEM_CADEADO = true;
// quem gravou cada dia por ultimo: 'pessoaId|AAAA-MM-DD' -> { quem, quando, origem }
let QUEM_DIA = {};
let APROVADOS = [];                       // setores que o gestor deu por fechados
// Diarias dispensadas a mao nesta escala. Uma linha por data + cargo +
// rotulo: e decisao pontual daquele dia, nunca regra do dia da semana.
let DISPENSAS = [];
function dispensasDaEscala() { return DISPENSAS; }
let gradeCarregando = false;
let gradeErro = null;
let painel = 'problemas';                 // problemas | diarias

const CORES_AUSENCIA = {
  F: '#9aa5a1', FE: '#5b8def', AT: '#b45309', FT: '#b42318', FC: '#7a5bb5', BH: '#0e8a86',
  FG: '#c2410c',
};

// -------------------------------------------------------------------
// a janela aberta
// -------------------------------------------------------------------
// A escala nao e mais presa ao mes civil: ela e uma JANELA que comeca
// num domingo e dura N semanas (4 por padrao, mudavel em
// Configuracoes). Assim uma escala pode comecar em dezembro e terminar
// em janeiro, que e como a casa trabalha.
//
// A janela fica em escala_versoes.data_inicio / .data_fim. As colunas
// ano e mes continuam gravadas, so para nao quebrar nada antigo.

const MES_NOME = ['', 'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho',
                  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function hojeISO() {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
}
function domingoDaSemana(iso) { return Regras.maisDias(iso, -Regras.diaSemana(iso)); }

// de quantas semanas e cada escala nova desta unidade
function semanasPadrao() {
  const c = (CONFIG_ESCALA || []).find(x => x.unidade_id === unidadeAtual);
  return Math.max(1, Math.min(12, Number(c?.semanas_padrao) || 4));
}

// janela sugerida quando ainda nao existe versao nenhuma: o domingo
// desta semana, pelo numero de semanas configurado
function janelaPadrao() {
  const ini = domingoDaSemana(hojeISO());
  return { ini, fim: Regras.maisDias(ini, semanasPadrao() * 7 - 1) };
}

function primeiroDia() { return gradeIni; }
function ultimoDia() { return gradeFim; }
function diasDoPeriodo() { return Regras.listaDeDatas(primeiroDia(), ultimoDia()); }
function diasDoMes() { return diasDoPeriodo(); }      // nome antigo, ainda usado

// quantas semanas inteiras a janela tem (0 se nao fecha em semanas)
function semanasDaJanela() {
  const n = Regras.listaDeDatas(gradeIni, gradeFim).length;
  return n % 7 === 0 ? n / 7 : 0;
}

function rotuloPeriodo() {
  if (!gradeIni) return 'escala';
  const sem = semanasDaJanela();
  return `${dataBR(gradeIni)} a ${dataBR(gradeFim)}`
    + (sem ? ` &middot; ${sem} semana${sem > 1 ? 's' : ''}` : '');
}
function rotuloPeriodoCurto() {
  return gradeIni ? `${dataBR(gradeIni)} a ${dataBR(gradeFim)}` : '';
}

// -------------------------------------------------------------------
// carga
// -------------------------------------------------------------------
// alvo: 'hoje' (padrao), uma data dentro da janela, ou {ini, fim} para
// abrir uma janela que ainda nao tem versao criada
// Depois de gravar (gerar, encaixar FC, sugestao, aprovar, voltar copia...)
// recarrega a escala que esta ABERTA. carregarGrade() sem nada abre a
// escala de hoje: quem trabalhava em janeiro voltava para dezembro a cada
// gravacao (29/12/2026, encaixando as FC uma a uma).
function recarregarGrade() {
  return carregarGrade(gradeVersao ? { ini: gradeIni, fim: gradeFim } : undefined);
}

async function carregarGrade(alvo) {
  gradeCarregando = true; gradeErro = null; pintar();
  try {
    let v = null;
    if (alvo && alvo.ini) {
      // janela pedida na mao: procura versao que comece nela
      const { data, error } = await sb.from('escala_versoes').select('*')
        .eq('unidade_id', unidadeAtual).eq('data_inicio', alvo.ini)
        .limit(1);
      if (error) throw error;
      v = (data && data[0]) || null;
      gradeIni = alvo.ini; gradeFim = alvo.fim;
    } else {
      // abre a janela que contem a data pedida (ou hoje); se nao
      // houver, a ultima que existe
      const dia = (typeof alvo === 'string' && alvo) || hojeISO();
      const { data, error } = await sb.from('escala_versoes').select('*')
        .eq('unidade_id', unidadeAtual)
        .lte('data_inicio', dia).gte('data_fim', dia).limit(1);
      if (error) throw error;
      v = (data && data[0]) || null;
      if (!v) {
        const { data: ult } = await sb.from('escala_versoes').select('*')
          .eq('unidade_id', unidadeAtual)
          .order('data_inicio', { ascending: false }).limit(1);
        v = (ult && ult[0]) || null;
      }
      if (v) { gradeIni = v.data_inicio; gradeFim = v.data_fim; }
      else { const j = janelaPadrao(); gradeIni = j.ini; gradeFim = j.fim; }
    }
    gradeVersao = v;

    // as escalas da unidade, para a lista "qual escala" do cabecalho
    const { data: lv } = await sb.from('escala_versoes')
      .select('id,data_inicio,data_fim')
      .eq('unidade_id', unidadeAtual)
      .order('data_inicio', { ascending: true });
    listaVersoes = lv || [];

    GRADE = {}; IMPORTADOS = {}; MANUAIS = new Set(); TRAVADOS = new Set();
    DISPENSAS = []; APROVADOS = []; QUEM_DIA = {};
    if (gradeVersao) {
      // setores que o gestor conferiu e deu por fechados
      APROVADOS = await sel('escala_setores_aprovados', '*',
        q => q.eq('versao_id', gradeVersao.id)).catch(() => []);
      // diarias que o gestor dispensou a mao nesta escala
      DISPENSAS = await sel('escala_diarias_dispensadas', '*',
        q => q.eq('versao_id', gradeVersao.id)).catch(() => []);
      // sel() le em paginas de 1000: o mes inteiro passa disso com folga
      const lerDias = (cols) => sel('escala_dias', cols,
        q => q.eq('versao_id', gradeVersao.id).order('funcionario_id').order('data'));
      let ds;
      try {
        // quem mudou (SQL_ESCALA_QUEM_MUDOU.sql): sem a coluna, segue sem
        ds = await lerDias('funcionario_id,data,codigo,origem,travado,alterado_por,atualizado_em');
        TEM_CADEADO = true; TEM_QUEM = true;
      } catch (e0) {
        if (!/alterado_por|travado/i.test(e0.message || '')) throw e0;
        TEM_QUEM = false;
      }
      if (!ds) try {
        ds = await lerDias('funcionario_id,data,codigo,origem,travado');
        TEM_CADEADO = true;
      } catch (e) {
        // coluna do cadeado ainda nao criada: segue sem ele
        if (!/travado/i.test(e.message || '')) throw e;
        TEM_CADEADO = false;
        ds = await lerDias('funcionario_id,data,codigo,origem');
      }
      (ds || []).forEach(d => {
        const k = d.funcionario_id + '|' + d.data;
        if (d.origem === 'importado') { IMPORTADOS[k] = d.codigo; return; }
        GRADE[k] = d.codigo;
        if (d.origem === 'manual') MANUAIS.add(k);
        if (d.travado) TRAVADOS.add(k);
        if (d.alterado_por || d.atualizado_em) {
          QUEM_DIA[k] = { quem: d.alterado_por || null, quando: d.atualizado_em || null, origem: d.origem };
        }
      });
    }

    // O que veio antes da janela: 3 semanas, para o ciclo de domingos
    // (3 trabalhados e 1 de folga) continuar na virada - a regra olha ate
    // 3 domingos para tras. Com 7 dias so, a escala de 03/01 so enxergava
    // o domingo 27/12 e o ciclo recomecava do zero (17/12/2026). Tambem
    // cobre as regras 4, 6 e 7 e o mes civil inteiro (regra 5b).
    PREFIXO = {};
    const seteDias = Regras.maisDias(primeiroDia(), -21);
    const doMes = primeiroDia().slice(0, 8) + '01';
    const antes = seteDias < doMes ? seteDias : doMes;
    const { data: vsA } = await sb.from('escala_versoes').select('id')
      .eq('unidade_id', unidadeAtual)
      .lt('data_fim', primeiroDia())
      .order('data_fim', { ascending: false }).limit(1);
    if (vsA && vsA[0]) {
      const ds = await sel('escala_dias', 'funcionario_id,data,codigo',
        q => q.eq('versao_id', vsA[0].id).gte('data', antes)
              .lt('data', primeiroDia()).order('funcionario_id').order('data'));
      (ds || []).forEach(d => { PREFIXO[d.funcionario_id + '|' + d.data] = d.codigo; });
    }
    Object.assign(PREFIXO, IMPORTADOS);
    await carregarDeFora();
    // o feriado e a folga compensatoria de outras escalas (escala-compensa.js)
    if (typeof carregarCompensa === 'function') await carregarCompensa();
  } catch (e) {
    gradeErro = e.message || String(e);
  }
  gradeCarregando = false;
  revalidar();
  pintar();
}

// O mes pode comecar no meio: a escala nova arranca no domingo 13/12 e a
// semana de 06 a 12 veio importada. Os dias importados sao fixos - valem
// para dias seguidos e descanso, mas nao entram na conta de folgas da
// semana nem podem ser editados.
function inicioDaEscala() {
  const doMes = Object.keys(IMPORTADOS)
    .map(k => k.split('|')[1])
    .filter(iso => iso >= primeiroDia() && iso <= ultimoDia());
  if (!doMes.length) return primeiroDia();
  return Regras.maisDias(doMes.sort().pop(), 1);
}
function ehFixo(iso) { return iso < inicioDaEscala(); }

// primeiro e ultimo dia deste mes que vieram da escala anterior
function faixaImportada() {
  const d = Object.keys(IMPORTADOS).map(k => k.split('|')[1])
    .filter(iso => iso >= primeiroDia() && iso <= ultimoDia()).sort();
  return d.length ? { de: d[0], ate: d[d.length - 1] } : null;
}

// As coberturas que tocam a janela aberta. A pessoa que cobre tem de
// ser desta unidade: cobertura entre unidades ainda nao entra na
// contagem (a grade da outra unidade nao esta carregada aqui).
function coberturasDoPeriodo() {
  return (QUEM_COBRE || []).filter(c => c.ativo !== false
    && c.unidade_id === unidadeAtual
    && (EQUIPE.find(p => p.id === c.funcionario_id) || {}).unidade_id === unidadeAtual
    && c.data_inicio <= ultimoDia() && c.data_fim >= primeiroDia())
    .concat(historicoDeCargo());
}

// Mudanca de cargo no MEIO da escala aberta (a Elinara, cumim ate 27/12
// e caixa desde 28/12, na escala de 06/12 a 02/01): ela entra na escala
// no cargo novo e os dias de antes voltam para o cargo anterior por uma
// cobertura que nao existe no banco - so para a conta, a tela e o papel
// dizerem o que foi trabalhado. Escala que acaba antes da mudanca nem
// precisa disto: la ela ja entra no cargo anterior (equipeDaJanela).
function historicoDeCargo() {
  const ini = primeiroDia(), fim = ultimoDia();
  if (!ini || !fim) return [];
  return equipeDaUnidade()
    .filter(p => p.cargo_anterior_id && p.cargo_anterior_ate
      && p.cargo_anterior_ate >= ini && p.cargo_anterior_ate < fim)
    .map(p => ({ id: 'hist_' + p.id, unidade_id: unidadeAtual, funcionario_id: p.id,
      cargo_id: p.cargo_anterior_id, coberto_id: null, nas_folgas: false,
      data_inicio: ini, data_fim: p.cargo_anterior_ate, dias_semana: null,
      turno: null, ativo: true, historico: true }));
}

// ===================================================================
// COBERTURA ENTRE UNIDADES
// -------------------------------------------------------------------
// Uma linha de "Quem cobre quem" cuja pessoa e de outra unidade liga as
// duas escalas (a Iana do Centro nas folgas da Zuleide no Parque 10; a
// Jessica do Parque 10 nas folgas do Victor no Centro). Cada unidade le
// da outra so o que precisa, como esta gravado:
//   - na casa de quem cobre: as folgas de quem e coberto, la. Nesses dias
//     ela pode receber o codigo "trabalho em outra unidade" (P10, CT).
//   - onde a cobertura acontece: os dias em que a escala da casa dela
//     diz que ela vem. Esses dias fecham a cobertura do cargo aqui.
// ===================================================================
let DE_FORA = {};   // 'pessoaId|iso' -> codigo gravado na escala da outra unidade
let VISITAS = [];   // [{ pessoa, cargo_id, data, turno }] quem vem de fora cobrir aqui
let SAIDAS = [];    // [{ pessoa_id, cod, dias, sempre, coberto }] gente daqui que vai la
// 'cargoId|iso' -> nome: na outra unidade alguem ja esta no posto pela
// "porta" do substituto (turno de pessoa nomeada, como o L do caixa do
// Delivery). Nesse dia a folga ja esta coberta la e ninguem daqui vai.
let PORTA_LA = {};

function unidadeDaPessoa(pid) { return (EQUIPE.find(p => p.id === pid) || {}).unidade_id; }

function coberturasCruzadas() {
  return (QUEM_COBRE || []).filter(c => {
    if (c.ativo === false) return false;
    if (c.data_inicio > ultimoDia() || c.data_fim < primeiroDia()) return false;
    const casa = unidadeDaPessoa(c.funcionario_id);
    if (!casa || casa === c.unidade_id) return false;
    return c.unidade_id === unidadeAtual || casa === unidadeAtual;
  });
}

// o codigo que, na escala da unidade `casa`, quer dizer "trabalhando na
// unidade `destino`"
function codigoNaOutraUnidade(casa, destino) {
  const t = TURNOS.find(x => x.unidade_id === casa && x.outra_unidade_id === destino);
  return t ? t.codigo : null;
}

function setorFechadoEm(uni, setorId, iso) {
  return (ESPECIAIS || []).some(e => e.unidade_id === uni && e.data === iso
    && (e.setores_fora || []).indexOf(setorId) >= 0);
}

async function carregarDeFora() {
  DE_FORA = {}; VISITAS = []; SAIDAS = []; PORTA_LA = {};
  const cruz = coberturasCruzadas();
  if (!cruz.length) return;
  const versoesLa = {};                  // unidade -> [versao_id]
  const versoesDe = async (uni) => {
    if (!versoesLa[uni]) {
      const { data: vs } = await sb.from('escala_versoes').select('id')
        .eq('unidade_id', uni)
        .lte('data_inicio', ultimoDia()).gte('data_fim', primeiroDia());
      versoesLa[uni] = (vs || []).map(v => v.id);
    }
    return versoesLa[uni];
  };
  const porUni = {};                     // unidade -> Set(pessoaId) a ler la
  const quer = (u, pid) => { (porUni[u] = porUni[u] || new Set()).add(pid); };
  cruz.forEach(c => {
    if (c.unidade_id === unidadeAtual) quer(unidadeDaPessoa(c.funcionario_id), c.funcionario_id);
    else if (c.coberto_id) quer(c.unidade_id, c.coberto_id);
  });
  for (const uni of Object.keys(porUni)) {
    const ids = await versoesDe(uni);
    if (!ids.length) continue;
    const ds = await sel('escala_dias', 'funcionario_id,data,codigo',
      q => q.in('versao_id', ids).in('funcionario_id', [...porUni[uni]])
            .gte('data', primeiroDia()).lte('data', ultimoDia())
            .order('funcionario_id').order('data'));
    (ds || []).forEach(d => { DE_FORA[d.funcionario_id + '|' + d.data] = d.codigo; });
  }

  // Gente daqui que cobre "nas folgas" de alguem de la: o posto pode ja
  // estar coberto la por alguem da propria unidade, entrando pela porta
  // do substituto. Caso de 22/12/2026: o Victor (Supervisao do Centro)
  // cobre a folga da Delymar (caixa do Delivery) quando a Supervisao
  // deixa, no turno L; a Jessica, do Parque 10, so vai na folga que
  // sobrou. Sem isto o Parque 10 mandava a Jessica nas duas.
  for (const c of cruz) {
    if (c.unidade_id === unidadeAtual || !c.nas_folgas || !c.coberto_id) continue;
    const portas = portasDoCargo(c.cargo_id, c.unidade_id);
    if (!portas.length) continue;
    const ids = await versoesDe(c.unidade_id);
    if (!ids.length) continue;
    const ds = await sel('escala_dias', 'funcionario_id,data,codigo',
      q => q.in('versao_id', ids).in('codigo', portas)
            .gte('data', primeiroDia()).lte('data', ultimoDia()));
    (ds || []).forEach(d => {
      if (d.funcionario_id === c.coberto_id) return;
      const p = EQUIPE.find(x => x.id === d.funcionario_id);
      PORTA_LA[c.cargo_id + '|' + d.data] = p ? nomeExibido(p.nome) : 'alguem de la';
    });
  }
  montarDeFora(cruz);
}

// Turnos "de pessoa nomeada" (especial) que a cobertura minima do cargo
// aceita: a porta por onde entra quem cobre o dono do posto.
function portasDoCargo(cargoId, uni) {
  const cods = new Set();
  (COBERTURA || []).forEach(e => {
    if (e.cargo_id !== cargoId) return;
    (e.turnos || []).forEach(cod => {
      const t = TURNOS.find(x => x.unidade_id === uni && x.codigo === cod);
      if (t && t.especial && t.trabalha) cods.add(cod);
    });
  });
  return [...cods];
}

function montarDeFora(cruz) {
  VISITAS = []; SAIDAS = [];
  const dias = Regras.listaDeDatas(primeiroDia(), ultimoDia());
  const vale = (c, iso) => iso >= c.data_inicio && iso <= c.data_fim
    && (!c.dias_semana || !c.dias_semana.length || c.dias_semana.indexOf(Regras.diaSemana(iso)) >= 0);
  cruz.forEach(c => {
    const casa = unidadeDaPessoa(c.funcionario_id);
    const quem = EQUIPE.find(x => x.id === c.funcionario_id);
    const coberto = c.coberto_id ? EQUIPE.find(x => x.id === c.coberto_id) : null;
    if (c.unidade_id === unidadeAtual) {
      // vem de fora: conta no dia em que a escala da casa dela diz que
      // ela esta aqui, no turno daqui escolhido na cobertura
      const turno = c.turno || (coberto && coberto.turno_padrao) || null;
      dias.forEach(iso => {
        if (!vale(c, iso)) return;
        const cod = DE_FORA[c.funcionario_id + '|' + iso];
        const t = TURNOS.find(x => x.unidade_id === casa && x.codigo === cod);
        if (!t || t.outra_unidade_id !== unidadeAtual) return;
        VISITAS.push({ pessoa: quem, cargo_id: c.cargo_id, data: iso, turno });
      });
      return;
    }
    // vai daqui para la: nos dias de folga de quem ela cobre, la
    const cod = codigoNaOutraUnidade(unidadeAtual, c.unidade_id);
    if (!cod) return;
    const st = (cargoDe(c.cargo_id) || {}).setor_id;
    const lista = dias.filter(iso => {
      if (!vale(c, iso)) return false;
      if (setorFechadoEm(c.unidade_id, st, iso)) return false;   // la nem abre
      if (!c.nas_folgas) return true;
      if (!coberto) return false;
      const cc = Regras.afastadoEm(coberto, iso) || DE_FORA[coberto.id + '|' + iso];
      if (!cc) return false;
      const tt = TURNOS.find(x => x.unidade_id === c.unidade_id && x.codigo === cc);
      if (!tt || tt.trabalha) return false;
      // folga que alguem de la ja cobre pela porta do posto: nao vai
      return !PORTA_LA[c.cargo_id + '|' + iso];
    });
    if (lista.length) SAIDAS.push({ pessoa_id: c.funcionario_id, cod, dias: lista,
      sempre: (c.prioridade || 'sempre') !== 'quando_der',
      coberto: coberto ? nomeExibido(coberto.nome) : null });
  });
}

// quem vem de outra unidade cobrir um cargo, nos dias pedidos, para as
// telas e a folha mostrarem a pessoa embaixo do cargo que ela cobre
//   -> [{ pessoa, cargo_id, casa, porDia: { iso: turno } }]
function visitasDoCargo(cargoId, dias) {
  const dentro = new Set(dias || []);
  const por = {};
  VISITAS.forEach(v => {
    if (v.cargo_id !== cargoId || !dentro.has(v.data) || !v.pessoa) return;
    const k = v.pessoa.id;
    if (!por[k]) por[k] = { pessoa: v.pessoa, cargo_id: cargoId,
                            casa: nomeUnidade(v.pessoa.unidade_id), porDia: {} };
    por[k].porDia[v.data] = v.turno;
  });
  return Object.keys(por).map(k => por[k])
    .sort((a, b) => (a.pessoa.nome || '').localeCompare(b.pessoa.nome || '', 'pt-BR'));
}

// o que a outra unidade acrescenta ao validador desta
function ctxDeFora(dias, coberturas) {
  const diasV = Object.assign({}, dias);
  VISITAS.forEach(v => { if (v.turno) diasV[v.pessoa.id + '|' + v.data] = v.turno; });
  const vistos = {};
  VISITAS.forEach(v => { vistos[v.pessoa.id] = v.pessoa; });
  return {
    dias: diasV,
    visitantes: Object.keys(vistos).map(k => vistos[k]),
    coberturas: (coberturas || []).concat(VISITAS.map(v => ({
      funcionario_id: v.pessoa.id, cargo_id: v.cargo_id, data_inicio: v.data,
      data_fim: v.data, turno: v.turno, ativo: true }))),
    saidas: SAIDAS,
  };
}

function revalidar() {
  if (!gradeIni) return;
  gradeDiag = diagnosticar(GRADE);
}

// O validador sobre uma grade qualquer: a de verdade (revalidar) ou uma
// previa - a sugestao de solucao confere cada opcao assim antes de
// mostrar, sem tocar na grade.
function diagnosticar(grade) {
  const diag = Regras.validar({
    pessoas: equipeDaJanela(),
    turnos: TURNOS.filter(t => t.unidade_id === unidadeAtual),
    cargos: cargosDaUnidade(),
    setores: SETORES.filter(x => x.unidade_id === unidadeAtual),
    cobertura: COBERTURA.filter(c => cargosDaUnidade().some(g => g.id === c.cargo_id)),
    feriados: FERIADOS.filter(f => f.unidade_id === unidadeAtual),
    especiais: ESPECIAIS.filter(e => e.unidade_id === unidadeAtual),
    dispensas: dispensasDaEscala(),
    ...ctxDeFora(grade, coberturasDoPeriodo()),
    prefixo: PREFIXO,
    inicio: inicioDaEscala(), fim: ultimoDia(),
  });
  // regra 18: folga compensatoria do feriado (escala-compensa.js)
  return typeof juntarCompensa === 'function' ? juntarCompensa(diag, grade) : diag;
}

// -------------------------------------------------------------------
// a lista "qual escala" do cabecalho (no lugar das setas, 21/12/2026)
// -------------------------------------------------------------------
// Cada escala leva o nome do mes em que cai a maior parte dela: a de
// 06/12 a 02/01 e a de dezembro, a de 03/01 a 30/01 e a de janeiro.
// Ao abrir a pagina continua valendo a escala que contem HOJE.
function nomeDaEscala(ini, fim) {
  const n = Regras.listaDeDatas(ini, fim).length;
  const meio = Regras.maisDias(ini, Math.floor(n / 2));
  const mes = MES_NOME[Number(meio.slice(5, 7))];
  return mes.charAt(0).toUpperCase() + mes.slice(1) + '/' + meio.slice(0, 4);
}

function opcoesDeEscala() {
  const hoje = hojeISO();
  const curto = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7);
  const ops = (listaVersoes || []).map(v => {
    const atual = v.data_inicio <= hoje && hoje <= v.data_fim;
    const sel = gradeVersao && gradeVersao.id === v.id;
    return `<option value="${v.data_inicio}" ${sel ? 'selected' : ''}>`
      + `${nomeDaEscala(v.data_inicio, v.data_fim)} &middot; ${curto(v.data_inicio)} a ${curto(v.data_fim)}`
      + `${atual ? ' (atual)' : ''}</option>`;
  });
  // janela aberta sem escala criada (a proxima, antes de criar)
  if (!gradeVersao && gradeIni) {
    ops.push(`<option value="${gradeIni}" selected>${nomeDaEscala(gradeIni, gradeFim)}`
      + ` &middot; ${curto(gradeIni)} a ${curto(gradeFim)} (sem escala)</option>`);
  } else if (ehAdmin) {
    ops.push('<option value="proxima">+ Proxima escala...</option>');
  }
  return ops.join('');
}

async function escolherEscala(valor) {
  if (valor === 'proxima') {
    // logo depois da ULTIMA escala que existe, do tamanho padrao
    const ult = (listaVersoes || []).slice(-1)[0];
    const ini = ult ? Regras.maisDias(ult.data_fim, 1) : janelaPadrao().ini;
    await carregarGrade({ ini, fim: Regras.maisDias(ini, semanasPadrao() * 7 - 1) });
    return;
  }
  await carregarGrade(valor);
}

// -------------------------------------------------------------------
// criar a escala
// -------------------------------------------------------------------
function abrirCriarVersao() {
  if (!ehAdmin) return;
  const ini = Regras.diaSemana(gradeIni) === 0 ? gradeIni : domingoDaSemana(gradeIni);
  modal('Nova escala', `
    <div class="campos">
      <div class="campo"><label>Comeca em (domingo)</label>
        <input type="date" id="nv-ini" value="${ini}"
          oninput="document.getElementById('nv-fim').textContent = previsaoFimDaEscala()"></div>
      <div class="campo"><label>Quantas semanas</label>
        <input type="number" min="1" max="12" id="nv-sem" value="${semanasPadrao()}"
          oninput="document.getElementById('nv-fim').textContent = previsaoFimDaEscala()"></div>
    </div>
    <p class="sub">Vai de ${dataBR(ini)} ate <strong id="nv-fim">${dataBR(Regras.maisDias(ini, semanasPadrao() * 7 - 1))}</strong>.
      A escala nao precisa caber num mes: ela pode comecar em dezembro e terminar em janeiro.
      O padrao de semanas se muda em Cadastro &rsaquo; Configuracoes.</p>
  `, `
    <span></span>
    <div style="display:flex;gap:10px">
      <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" onclick="criarVersao()">Criar a escala</button>
    </div>
  `);
}

// Mudar a janela de uma escala que ja existe. Serve para esticar a
// escala de dezembro ate 09/01 sem perder o que ja esta preenchido.
// Os dias que ficarem FORA da janela nova continuam gravados, mas
// param de aparecer e de ser validados.
function abrirEditarVersao() {
  if (!ehAdmin || !gradeVersao) return;
  const sem = semanasDaJanela() || 4;
  modal('Periodo desta escala', `
    <div class="campos">
      <div class="campo"><label>Comeca em (domingo)</label>
        <input type="date" id="nv-ini" value="${gradeIni}"
          oninput="document.getElementById('nv-fim').textContent = previsaoFimDaEscala()"></div>
      <div class="campo"><label>Quantas semanas</label>
        <input type="number" min="1" max="12" id="nv-sem" value="${sem}"
          oninput="document.getElementById('nv-fim').textContent = previsaoFimDaEscala()"></div>
    </div>
    <p class="sub">Hoje vai de ${dataBR(gradeIni)} a ${dataBR(gradeFim)}.
      Vai passar a ir ate <strong id="nv-fim">${dataBR(Regras.maisDias(gradeIni, sem * 7 - 1))}</strong>.
      Nada do que ja esta preenchido se perde: dia que ficar fora da janela nova
      so para de aparecer, e volta se voce esticar de novo.</p>
  `, `
    <span></span>
    <div style="display:flex;gap:10px">
      <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" onclick="salvarPeriodoVersao()">Salvar o periodo</button>
    </div>
  `);
}

async function salvarPeriodoVersao() {
  if (!(await garantirSessao()) || !gradeVersao) return;
  const ini = document.getElementById('nv-ini').value;
  const sem = Math.max(1, Math.min(12, Number(document.getElementById('nv-sem').value) || 1));
  if (!ini) { toast('Escolha o dia em que a escala comeca.', 'erro'); return; }
  const fim = Regras.maisDias(ini, sem * 7 - 1);

  const { data: bate } = await sb.from('escala_versoes').select('data_inicio,data_fim')
    .eq('unidade_id', unidadeAtual).neq('id', gradeVersao.id)
    .lte('data_inicio', fim).gte('data_fim', ini).limit(1);
  if (bate && bate[0]) {
    toast(`Bate com a escala de ${dataBR(bate[0].data_inicio)} a ${dataBR(bate[0].data_fim)}.`, 'erro');
    return;
  }

  const [a, m] = ini.split('-');
  const { error } = await sb.from('escala_versoes')
    .update({ data_inicio: ini, data_fim: fim, ano: Number(a), mes: Number(m) })
    .eq('id', gradeVersao.id);
  if (error) { toast('Nao salvou: ' + error.message, 'erro'); return; }
  registrar('Periodo da escala alterado', `${dataBR(gradeVersao.data_inicio)} a ${dataBR(gradeVersao.data_fim)}`
    + ` -> ${dataBR(ini)} a ${dataBR(fim)}`);
  fecharModal();
  toast('Periodo salvo.', 'ok');
  await carregarGrade(ini);
}

function previsaoFimDaEscala() {
  const ini = document.getElementById('nv-ini').value;
  const sem = Math.max(1, Math.min(12, Number(document.getElementById('nv-sem').value) || 1));
  return ini ? dataBR(Regras.maisDias(ini, sem * 7 - 1)) : '-';
}

async function criarVersao() {
  if (!(await garantirSessao())) return;
  const ini = document.getElementById('nv-ini')?.value || gradeIni;
  const sem = Math.max(1, Math.min(12, Number(document.getElementById('nv-sem')?.value) || semanasPadrao()));
  if (!ini) { toast('Escolha o dia em que a escala comeca.', 'erro'); return; }
  if (Regras.diaSemana(ini) !== 0
      && !confirm('A escala nao esta comecando num domingo. A semana da escala vai de domingo a sabado,'
        + ' entao a primeira e a ultima semana ficam partidas. Criar assim mesmo?')) return;
  const fim = Regras.maisDias(ini, sem * 7 - 1);

  // nao deixa duas escalas da mesma unidade se sobreporem
  const { data: bate } = await sb.from('escala_versoes').select('data_inicio,data_fim')
    .eq('unidade_id', unidadeAtual)
    .lte('data_inicio', fim).gte('data_fim', ini).limit(1);
  if (bate && bate[0]) {
    toast(`Ja existe escala de ${dataBR(bate[0].data_inicio)} a ${dataBR(bate[0].data_fim)} nesta unidade.`, 'erro');
    return;
  }

  const [a, m] = ini.split('-');
  const { data, error } = await sb.from('escala_versoes')
    .insert({ unidade_id: unidadeAtual, ano: Number(a), mes: Number(m),
              data_inicio: ini, data_fim: fim,
              criado_por: user?.id })
    .select().single();
  if (error) { toast('Nao criou: ' + error.message, 'erro'); return; }
  registrar('Escala criada', `${dataBR(ini)} a ${dataBR(fim)}`, { versao: data.id });
  fecharModal();
  toast('Escala criada.', 'ok');
  await carregarGrade(ini);
}

// -------------------------------------------------------------------
// turnos que esta pessoa pode receber
// -------------------------------------------------------------------
function turnosDaPessoa(p) {
  const todos = TURNOS.filter(t => t.unidade_id === unidadeAtual);
  const ausencias = todos.filter(t => !t.trabalha);
  let trab = todos.filter(t => t.trabalha);

  if (p.turno_fixo) {
    trab = trab.filter(t => t.codigo === p.turno_fixo);
  } else {
    const lista = p.turnos_permitidos;
    trab = trab.filter(t => {
      if (lista && lista.length) return lista.includes(t.codigo);
      if (t.especial) return false;                    // C, D, L: so quem foi nomeada
      return !t.tipo_escala || t.tipo_escala === escalaDe(p);
    });
  }
  return { trab, ausencias };
}

// -------------------------------------------------------------------
// antes de gravar uma mudanca feita a mao: o que ela QUEBRA
// -------------------------------------------------------------------
// Confere a escala como ela ficaria e compara com a de agora. So o erro
// NOVO pergunta (aviso de hora extra nao, para nao perguntar a toda hora).
// Caso real (30/12/2026): tres dias da Delymar trocados a mao deixaram
// 6 dias de trabalho numa semana e 7 seguidos, e ninguem viu na hora.
// `mud` = { 'pid|iso': codigo } (null = deixar em branco).
// Devolve true se pode gravar.
function confirmarMudanca(mud) {
  const depois = Object.assign({}, GRADE);
  Object.keys(mud).forEach(k => { if (mud[k]) depois[k] = mud[k]; else delete depois[k]; });
  const chave = p => [p.regra, p.pessoa || '', p.data || '', p.texto].join('|');
  const agora = new Set(((gradeDiag || diagnosticar(GRADE)).problemas || []).map(chave));
  const erros = (diagnosticar(depois).problemas || [])
    .filter(p => p.nivel === 'erro' && !agora.has(chave(p)));
  if (!erros.length) return true;
  const lista = erros.slice(0, 8)
    .map(p => '- ' + (p.pessoa ? nomeExibido(p.pessoa) + ': ' : '') + p.texto);
  if (erros.length > 8) lista.push(`- e mais ${erros.length - 8}`);
  return confirm((erros.length === 1 ? 'Esta mudanca quebra uma regra da escala:'
      : `Esta mudanca quebra ${erros.length} regras da escala:`)
    + '\n\n' + lista.join('\n')
    + '\n\nGravar mesmo assim?\n(OK grava; Cancelar deixa como estava.)');
}

// -------------------------------------------------------------------
// escrever numa celula
// -------------------------------------------------------------------
// opc.semAviso: quem chamou ja conferiu a mudanca inteira (arrastar).
async function porCodigo(pid, iso, cod, opc) {
  if (!ehAdmin) return;
  if (!gradeVersao) { toast('Crie a escala deste periodo primeiro.', 'erro'); return; }
  const k = pid + '|' + iso;
  const antes = GRADE[k];
  if (antes === cod) return;
  // dia com cadeado: a mao pode, mas pergunta antes
  const tinhaCadeado = TRAVADOS.has(k);
  if (tinhaCadeado && !confirm(cod
      ? 'Este dia esta com cadeado. Mudar mesmo assim?\n\nO cadeado continua no dia, com o codigo novo.'
      : 'Este dia esta com cadeado. Deixar em branco tira o cadeado junto.\n\nContinuar?')) return;
  if (!(opc && opc.semAviso) && !confirmarMudanca({ [k]: cod || null })) return;

  const eraManual = MANUAIS.has(k);
  if (cod) { GRADE[k] = cod; MANUAIS.add(k); }
  else { delete GRADE[k]; MANUAIS.delete(k); TRAVADOS.delete(k); }
  revalidar(); pintar();                               // responde na hora

  if (!(await garantirSessao())) return;
  let error;
  if (cod) {
    ({ error } = await sb.from('escala_dias').upsert(comQuem(
      { versao_id: gradeVersao.id, funcionario_id: pid, data: iso, codigo: cod,
        origem: 'manual', atualizado_em: new Date().toISOString() }),
      { onConflict: 'versao_id,funcionario_id,data' }));
  } else {
    ({ error } = await sb.from('escala_dias').delete()
      .eq('versao_id', gradeVersao.id).eq('funcionario_id', pid).eq('data', iso));
  }
  if (error) {
    if (antes) GRADE[k] = antes; else delete GRADE[k];  // desfaz
    if (eraManual) MANUAIS.add(k); else MANUAIS.delete(k);
    if (tinhaCadeado) TRAVADOS.add(k);
    revalidar(); pintar();
    toast('Nao salvou: ' + error.message, 'erro');
    return;
  }
  QUEM_DIA[k] = { quem: quemSou(), quando: new Date().toISOString(), origem: 'manual' };
  registrar('Dia alterado na grade', `${nomeDaPessoa(pid)} - ${dataBR(iso)}: `
    + `${antes ? nomeCurto(antes) : '(vazio)'} -> ${cod ? nomeCurto(cod) : '(vazio)'}`);
}

// Para o historico: o nome da pessoa e "A (Almoco)".
function nomeDaPessoa(pid) {
  const p = (EQUIPE || []).find(x => x.id === pid);
  return p ? nomeExibido(p.nome) : pid;
}
function nomeCurto(cod) {
  const t = turnoDe(cod);
  return t && t.nome && t.nome !== cod ? `${cod} (${t.nome})` : cod;
}

// Lista de trocas (sugestao, ajuste fino) em uma linha, para o historico.
function descreverMudancas(ms) {
  return (ms || []).map(x => `${nomeDaPessoa(x.pid)} ${dataBR(x.iso).slice(0, 5)}: `
    + `${x.de || '(vazio)'} -> ${x.para || '(vazio)'}`).join('; ');
}

// "mudado a mao por Fulana em 30/12 13:41", para o dia da grade.
function textoQuemMudou(k) {
  const q = QUEM_DIA[k];
  if (!q || (!q.quem && !q.quando)) return '';
  const quem = (q.quem ? ' por ' + q.quem : '') + (q.quando ? ' em ' + quandoCopia(q.quando) : '');
  if (q.origem === 'manual') return 'Marcado a mao' + quem;
  if (q.origem === 'importado') return 'Importado' + quem;
  return 'Feito pelo Gerar escala' + (quem ? ', aplicado' + quem : '');
}

// Poe ou tira o cadeado do dia. So o cadeado muda: o codigo fica.
async function alternarCadeado(pid, iso) {
  if (!ehAdmin || !gradeVersao) return;
  if (!TEM_CADEADO) {
    toast('O cadeado ainda nao foi ligado no banco: rode o SQL_ESCALA_CADEADO.sql.', 'aviso');
    return;
  }
  const k = pid + '|' + iso;
  if (GRADE[k] === undefined) {
    toast('Dia em branco nao leva cadeado. Marque o turno ou a folga primeiro.', 'aviso');
    return;
  }
  const poe = !TRAVADOS.has(k);
  if (poe) TRAVADOS.add(k); else TRAVADOS.delete(k);
  pintar();
  if (!(await garantirSessao())) return;
  const { error } = await sb.from('escala_dias').update({ travado: poe })
    .eq('versao_id', gradeVersao.id).eq('funcionario_id', pid).eq('data', iso);
  if (error) {
    if (poe) TRAVADOS.delete(k); else TRAVADOS.add(k);   // desfaz
    pintar();
    toast('Nao salvou o cadeado: ' + error.message, 'erro');
    return;
  }
  registrar(poe ? 'Cadeado posto' : 'Cadeado tirado', `${nomeDaPessoa(pid)} - ${dataBR(iso)} (${GRADE[k]})`);
}

function clicarCelula(pid, iso) {
  if (!ehAdmin) return;
  if (pincel === 'cadeado') return alternarCadeado(pid, iso);
  if (pincel === 'apagar') return porCodigo(pid, iso, null);
  if (pincel) return porCodigo(pid, iso, pincel);
  abrirDia(pid, iso);
}

function abrirDia(pid, iso) {
  const p = equipeDaJanela().find(x => x.id === pid);
  if (!p) return;
  if (Regras.afastadoEm(p, iso)) {
    toast(p.status === 'afastado'
      ? 'Esta afastada neste dia. Mude o periodo no cadastro dela.'
      : 'Esta de ferias neste dia. Mude o periodo no cadastro dela.', 'aviso');
    return;
  }
  const { trab: proprios, ausencias } = turnosDaPessoa(p);
  // "trabalhando em outra unidade" (P10, TDB): aparece para quem tem
  // cobertura cadastrada naquela unidade nesse dia, mesmo com turno fixo
  const foraDaCasa = TURNOS.filter(t => t.unidade_id === unidadeAtual && t.outra_unidade_id
    && t.trabalha && !proprios.includes(t)
    && (QUEM_COBRE || []).some(c => c.ativo !== false && c.funcionario_id === pid
      && c.unidade_id === t.outra_unidade_id && c.data_inicio <= iso && iso <= c.data_fim));
  // dia especial (24, 25, 31/12 e 01/01): o turno do dia vale para todo
  // mundo, o Salao tambem - aparece mesmo que nao seja da escala dela
  const esp = (ESPECIAIS || []).find(e => e.unidade_id === unidadeAtual && e.data === iso && e.turno_codigo);
  const tDia = esp ? TURNOS.find(t => t.unidade_id === unidadeAtual && t.codigo === esp.turno_codigo) : null;
  const doDia = (tDia && tDia.trabalha && !proprios.includes(tDia)) ? [tDia] : [];
  const trab = doDia.concat(proprios, foraDaCasa);
  const atual = GRADE[pid + '|' + iso] || '';
  const botao = (t) => `<button class="btn-cod ${atual === t.codigo ? 'on' : ''}"
      style="--c:${esc(t.cor || CORES_AUSENCIA[t.codigo] || '#78857f')}"
      onclick="porCodigo('${pid}','${iso}','${esc(t.codigo)}'); fecharModal();">
      <strong>${esc(t.codigo)}</strong><span>${esc(t.nome)}${
        t.hora_inicio ? `<br>${entradaNoDia(t, iso)}-${saidaNoDia(t, iso)}` : ''}</span></button>`;

  const probs = (gradeDiag?.porPessoa[pid] || []).filter(x => x.data === iso);

  const quemFoi = textoQuemMudou(pid + '|' + iso);
  modal(`${esc(nomeExibido(p.nome))} &middot; ${DIAS[Regras.diaSemana(iso)]} ${dataBR(iso)}`, `
    ${quemFoi && atual ? `<div class="sub" style="margin-bottom:8px">${esc(atual)}: ${esc(quemFoi)}</div>` : ''}
    ${probs.length ? `<div class="vazio aviso" style="text-align:left">
      ${probs.map(x => `<div>${esc(x.texto)}</div>`).join('')}</div>` : ''}
    <div class="campo largo"><label>Trabalho</label>
      <div class="cods">${trab.map(botao).join('') || '<span class="sub">Nenhum turno liberado para ela.</span>'}</div></div>
    <div class="campo largo"><label>Ausencia</label>
      <div class="cods">${ausencias.map(botao).join('')}</div></div>
  `, `
    <button class="btn-mini btn-perigo" onclick="porCodigo('${pid}','${iso}',null); fecharModal();">Deixar em branco</button>
    ${TEM_CADEADO && atual ? `<button class="btn-mini" onclick="alternarCadeado('${pid}','${iso}'); fecharModal();"
        title="Com cadeado, o gerador e as sugestoes nao mudam este dia">${
        TRAVADOS.has(pid + '|' + iso) ? '&#128275; Tirar o cadeado' : '&#128274; Por cadeado'}</button>` : ''}
    <button class="btn-sec" onclick="fecharModal()">Fechar</button>
  `);
}

// O "Mais" da barra da grade fecha ao clicar fora dele.
document.addEventListener('click', (e) => {
  document.querySelectorAll('details.mais[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; });
});
// Abre para a esquerda; se ali nao couber (tela estreita, o botao cai no
// comeco da linha), abre para a direita.
document.addEventListener('toggle', (e) => {
  const d = e.target;
  if (!d.matches || !d.matches('details.mais') || !d.open) return;
  const m = d.querySelector('.mais-menu');
  if (!m) return;
  m.style.left = ''; m.style.right = '';
  if (m.getBoundingClientRect().left < 8) { m.style.left = '0'; m.style.right = 'auto'; }
}, true);

// -------------------------------------------------------------------
// a tela
// -------------------------------------------------------------------
function telaGrade() {
  if (gradeCarregando) return '<div class="vazio">Carregando a grade...</div>';
  if (!gradeIni) { const j = janelaPadrao(); gradeIni = j.ini; gradeFim = j.fim; }

  const cabecalho = `
    <div class="linha-tit">
      <h2 class="disp">Escala de ${rotuloPeriodo()}</h2>
      <div class="barra-grade">
        <select class="qual-escala" onchange="escolherEscala(this.value)"
          title="Qual escala abrir" aria-label="Qual escala abrir">${opcoesDeEscala()}</select>
        <span class="chaveiro vistas">
          <button class="${vistaGrade === 'semana' ? 'on' : ''}" onclick="trocarVista('semana')">Semana</button>
          <button class="${vistaGrade === 'nomes' ? 'on' : ''}" onclick="trocarVista('nomes')">Quem trabalha</button>
          <button class="${vistaGrade === 'grade' ? 'on' : ''}" onclick="trocarVista('grade')">Cobertura</button>
        </span>
        ${gradeVersao ? `<button class="btn-sec" onclick="abrirMural()"
            title="Imprimir ou pendurar no mural">Mural</button>` : ''}
        ${ehAdmin && gradeVersao ? `<details class="mais">
            <summary class="btn-mini" title="Periodo, copias, setores aprovados e importar semana">Mais <span aria-hidden="true">&#9662;</span></summary>
            <div class="mais-menu" onclick="this.parentNode.open = false">
              <button onclick="abrirEditarVersao()"><strong>Periodo</strong>
                <small>Mudar as datas desta escala</small></button>
              <button onclick="abrirCopias()"><strong>Copias</strong>
                <small>Voltar a grade como estava antes</small></button>
              <button onclick="abrirHistorico()"><strong>Historico</strong>
                <small>Quem mudou o que, e quando</small></button>
              <button onclick="abrirAprovados()"><strong>Aprovados${(APROVADOS || []).length
                  ? ` (${APROVADOS.length})` : ''}</strong>
                <small>Setor fechado: o Gerar escala nao refaz</small></button>
              <button onclick="abrirImportar()"><strong>Importar semana</strong>
                <small>Trazer a semana anterior para esta escala</small></button>
            </div>
          </details>` : ''}
        ${ehAdmin && gradeVersao ? '<button class="btn-pri" onclick="abrirGerador()">Gerar escala</button>' : ''}
      </div>
    </div>`;

  if (gradeErro) {
    return cabecalho + `<div class="vazio aviso"><strong>Nao consegui carregar:</strong> ${esc(gradeErro)}</div>`;
  }
  if (!gradeVersao) {
    return cabecalho + `<div class="vazio" style="text-align:left">
      <strong>Nao existe escala de ${dataBR(gradeIni)} a ${dataBR(gradeFim)} nesta unidade.</strong><br><br>
      A escala comeca vazia: use o Gerar escala ou preencha dia a dia.
      Quem abre esta tela ve a escala assim que ela for criada.<br><br>
      ${ehAdmin ? '<button class="btn-pri" onclick="abrirCriarVersao()">Criar escala</button>'
                : 'Peca ao administrador para criar.'}</div>`;
  }

  const datas = diasDoMes();
  const pessoas = equipeDaJanela()
    .filter(naEscala);
  if (!pessoas.length) return cabecalho + '<div class="vazio">Nenhuma pessoa nesta unidade.</div>';

  const d = gradeDiag || { porPessoa: {}, porDia: {}, erros: [], avisos: [], diarias: [], feriados: {} };
  // Em branco conta so a janela que esta sendo montada, nao o mes civil.
  // Dia de ferias ou afastamento nao conta como buraco: a grade ja mostra
  // FE pelo cadastro e o quadradinho nem se edita - sem isso o placar
  // acusava dezenas de "dias em branco" que ninguem tem o que preencher.
  const aPreencher = datas.filter(iso => !ehFixo(iso));
  let emBranco = 0;
  pessoas.forEach(p => {
    aPreencher.forEach(iso => {
      if (Regras.afastadoEm(p, iso)) return;              // ja mostra FE
      if (GRADE[p.id + '|' + iso] === undefined) emBranco++;
    });
  });
  const preenchidos = pessoas.length * aPreencher.length - emBranco;
  const feriado = (iso) => d.feriados[iso];

  // ---- cabecalho dos dias ----
  const thDias = datas.map(iso => {
    const ds = Regras.diaSemana(iso);
    const fe = feriado(iso);
    return `<th class="dia ${ds === 0 ? 'domingo' : ''} ${fe ? 'feriado' : ''} ${ehFixo(iso) ? 'fixo' : ''}"
                title="${DIAS[ds]} ${dataBR(iso)}${fe ? ' - ' + esc(fe.nome || 'feriado') : ''}">
      <div class="ds">${DIAS[ds]}</div><div class="nd">${iso.slice(8)}</div></th>`;
  }).join('');

  // ---- uma pessoa ----
  const linha = (p) => {
    const probs = d.porPessoa[p.id] || [];
    const diasRuins = new Set(probs.filter(x => x.nivel === 'erro').map(x => x.data));
    const cels = datas.map(iso => {
      const fixo = ehFixo(iso);
      // dia dentro das ferias/afastamento: vem do cadastro e nao se edita aqui
      const afast = Regras.afastadoEm(p, iso);
      const cod = afast || (fixo ? IMPORTADOS : GRADE)[p.id + '|' + iso];
      const t = cod ? turnoDe(cod) : null;
      const cor = t ? (t.cor || CORES_AUSENCIA[cod] || '#78857f') : null;
      const ds = Regras.diaSemana(iso);
      const travado = fixo || !!afast;
      const cadeado = !travado && TRAVADOS.has(p.id + '|' + iso);
      // marca de cobertura: ela nao esta no cargo dela hoje
      const po = (d.posto || {})[p.id + '|' + iso];
      const cobre = (t && t.trabalha && po && !po.hist && po.cargo_id !== p.cargo_id)
        ? (po.sai ? 'hoje ela esta em ' : 'responde tambem por ')
          + nomeDoCargo(po.cargo_id, (cargoDe(p.cargo_id) || {}).setor_id)
        : '';
      return `<td class="cel ${ds === 0 ? 'domingo' : ''} ${diasRuins.has(iso) ? 'ruim' : ''} ${feriado(iso) ? 'feriado' : ''} ${travado ? 'fixo' : ''} ${cobre ? 'cobre' : ''} ${cadeado ? 'trancado' : ''}"
                  title="${esc(cobre)}${cobre && (afast || fixo) ? ' - ' : ''}${afast ? (p.status === 'afastado' ? 'afastada, pelo cadastro' : 'de ferias, pelo cadastro')
                                 : (fixo ? 'semana anterior, nao se edita aqui' : '')}${
                    cadeado ? (cobre ? ' - ' : '') + 'com cadeado: o gerador e as sugestoes nao mudam este dia' : ''}"
                  ${ehAdmin && !travado ? `onclick="clicarCelula('${p.id}','${iso}')"` : ''}>
        ${cod ? `<span class="cod" title="${esc(nomeTurno(cod, true))}${
                        !afast && !fixo && textoQuemMudou(p.id + '|' + iso)
                          ? ' - ' + esc(textoQuemMudou(p.id + '|' + iso)) : ''}"
                      style="background:${esc(cor)}">${esc(cod)}</span>`
              : '<span class="vazia">&middot;</span>'}${
          cadeado ? '<span class="cadeado" aria-label="com cadeado">&#128274;</span>' : ''}</td>`;
    }).join('');
    const nErros = probs.filter(x => x.nivel === 'erro').length;
    return `<tr>
      <th class="nome-fixo ${nErros ? 'ruim' : ''}">
        ${esc(nomeExibido(p.nome))}
        <div class="sub2">${esc(rotuloEscala(p))}${
          nErros ? ` &middot; <strong>${nErros} problema(s)</strong>` : ''}</div>
      </th>${cels}</tr>`;
  };

  // ---- contadores de cobertura de um cargo ----
  const linhasCobertura = (cargoId) => {
    const rots = [...new Set(COBERTURA.filter(c => c.cargo_id === cargoId).map(c => c.rotulo))];
    return rots.map(rot => {
      const cels = datas.map(iso => {
        const x = d.porDia[iso]?.[cargoId]?.[rot];
        if (!x) return '<td class="cel conta">—</td>';
        return `<td class="cel conta ${x.falta ? 'falta' : 'cheia'}"
                    title="${rot}: minimo ${x.minimo}, tem ${x.tem}">${x.tem}/${x.minimo}</td>`;
      }).join('');
      return `<tr class="linha-conta"><th class="nome-fixo conta">${esc(rot)}</th>${cels}</tr>`;
    }).join('');
  };

  // ---- agrupa por setor e cargo ----
  const grupos = setoresDaUnidade().map(st => ({
    st, cargos: cargosDaUnidade().filter(c => c.setor_id === st.id),
  })).concat([{ st: null, cargos: cargosDaUnidade().filter(c => !c.setor_id || !setorDe(c.setor_id)) }])
    .filter(g => g.cargos.length);

  const corpo = grupos.map(({ st, cargos }) => {
    const blocos = cargos.map(c => {
      const gente = pessoas.filter(f => f.cargo_id === c.id)
        .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
      if (!gente.length && !COBERTURA.some(x => x.cargo_id === c.id)) return '';
      return `<tr class="linha-cargo"><th class="nome-fixo">${esc(c.nome)}</th>
                <td colspan="${datas.length}"></td></tr>`
        + gente.map(linha).join('')
        + linhasCobertura(c.id);
    }).join('');
    if (!blocos) return '';
    const ap = st ? aprovacaoDe(st.id) : null;
    const selo = ap
      ? `<span class="selo-ok" title="Aprovado em ${esc(quandoCopia(ap.aprovado_em))}${
          ap.observacao ? ' - ' + esc(ap.observacao) : ''}">aprovado</span>`
      : '';
    const bot = (ehAdmin && st)
      ? `<button class="btn-mini" onclick="abrirAprovarSetor('${esc(st.id)}')"
           title="${ap ? 'Liberar este setor para mexer de novo'
                       : 'Dar este setor por fechado e guardar uma copia'}"
           >${ap ? 'liberar' : 'aprovar'}</button>`
      : '';
    return `<tr class="linha-setor2"><th class="nome-fixo">${esc(st ? st.nome : 'Sem setor')}
                ${selo} ${bot}</th>
              <td colspan="${datas.length}"></td></tr>` + blocos;
  }).join('');

  // ---- pincel ----
  const todosTurnos = TURNOS.filter(t => t.unidade_id === unidadeAtual);
  const pinceis = todosTurnos.map(t => `<button class="btn-pinc ${pincel === t.codigo ? 'on' : ''}"
      style="--c:${esc(t.cor || CORES_AUSENCIA[t.codigo] || '#78857f')}"
      title="${esc(t.nome)}${t.hora_inicio ? ' ' + hhmm(t.hora_inicio) + '-' + hhmm(t.hora_fim) : ''}"
      onclick="trocarPincel('${esc(t.codigo)}')">${esc(t.codigo)}</button>`).join('');

  return cabecalho + `
    <div class="placar">
      <div class="bloco ${d.erros.length ? 'alerta' : ''}"><div class="n">${d.erros.length}</div><div class="r">problemas</div></div>
      <div class="bloco"><div class="n">${d.avisos.length}</div><div class="r">avisos</div></div>
      <div class="bloco ${d.diarias.length ? 'alerta' : ''}"><div class="n">${d.diarias.reduce((a, x) => a + x.faltam, 0)}</div><div class="r">diarias no periodo</div></div>
      <div class="bloco"><div class="n">${preenchidos}</div><div class="r">dias preenchidos</div></div>
      <div class="bloco ${emBranco ? 'alerta' : ''}"><div class="n">${emBranco}</div><div class="r">dias em branco</div></div>
    </div>

    ${ehAdmin && vistaGrade === 'grade' ? `<div class="filtros">
      <button class="btn-mini" onclick="alternarPincel()">${pincelAberto ? '&#9662;' : '&#9656;'}
        Preencher varios dias de uma vez</button>
      <span class="sub">${pincelAberto
        ? 'Escolha um turno aqui embaixo. Depois disso, clicar num dia ja marca esse turno, sem abrir janela.'
        : 'Clicar num dia abre a janela com os turnos daquela pessoa.'}</span>
    </div>
    ${pincelAberto ? `<div class="filtros">
      <button class="btn-pinc ${pincel === null ? 'on' : ''}" onclick="trocarPincel(null)">abrir a janela</button>
      ${pinceis}
      <button class="btn-pinc ${pincel === 'apagar' ? 'on' : ''}" onclick="trocarPincel('apagar')">deixar em branco</button>
      ${TEM_CADEADO ? `<button class="btn-pinc ${pincel === 'cadeado' ? 'on' : ''}" onclick="trocarPincel('cadeado')"
          title="Clicar num dia poe ou tira o cadeado">&#128274; cadeado</button>` : ''}
      <span class="sub">${pincel === null ? 'nenhum turno escolhido: o clique abre a janela'
        : pincel === 'apagar' ? 'clicar num dia deixa ele em branco'
        : pincel === 'cadeado' ? 'clicar num dia poe ou tira o cadeado; o codigo do dia nao muda'
        : `clicar num dia ja marca <strong>${esc(pincel)}</strong>`}</span>
    </div>` : ''}` : ''}

    ${(() => {
      const fx = faixaImportada();
      if (!fx) return '';
      return `<div class="sub">Esta escala comeca em <strong>${dataBR(inicioDaEscala())}</strong>.
        Os dias de ${dataBR(fx.de)} a ${dataBR(fx.ate)} vieram da escala anterior: ficam em cinza,
        nao se editam e servem so para as regras de dias seguidos e de descanso valerem na virada.</div>`;
    })()}
    ${avisoAfastados()}
    ${vistaGrade === 'nomes' ? vistaNomes(d)
      : vistaGrade === 'grade' ? `<div class="tbox grade"><table>
          <thead><tr><th class="nome-fixo">&nbsp;</th>${thDias}</tr></thead>
          <tbody>${corpo}</tbody>
        </table></div>`
      : vistaSemana(d)}

    <div class="chaveiro" style="margin-top:4px">
      <button class="${painel === 'problemas' ? 'on' : ''}" onclick="painel='problemas';pintar()">Problemas (${d.erros.length})</button>
      <button class="${painel === 'diarias' ? 'on' : ''}" onclick="painel='diarias';pintar()">Diarias (${d.diarias.reduce((a, x) => a + x.faltam, 0)})</button>
      ${typeof painelCompensa === 'function' && feriadosDaJanela().length
        ? `<button class="${painel === 'compensa' ? 'on' : ''}" onclick="painel='compensa';pintar()">Folgas compensatorias (${typeof rotuloCompensa === 'function' ? rotuloCompensa() : contaFCPendentes() + ' a marcar'})</button>` : ''}
    </div>
    ${painel === 'problemas' ? painelProblemas(d)
      : painel === 'compensa' && typeof painelCompensa === 'function' ? painelCompensa()
      : painelDiarias(d)}
  `;
}

// Excecoes combinadas com a equipe (descanso de 11h em 24 e 31/12): nao
// sao aviso, mas o RH ainda precisa lancar as horas. Ficam numa lista
// propria, embaixo dos problemas.
function painelAcordos(d) {
  const l = d.acordos || [];
  if (!l.length) return '';
  const nomeP = (pid, nome) => {
    const p = (typeof EQUIPE !== 'undefined' ? EQUIPE : []).find(x => x.id === pid);
    return p ? nomeExibido(p.nome) : (nome || '');
  };
  return `<div class="tbox" style="margin-top:10px">
    <div style="padding:10px 14px;border-bottom:1px solid var(--borda);font-weight:700">
      Excecoes acordadas &mdash; para o RH &middot; ${l.length}</div>
    <div class="sub" style="padding:8px 14px 0">Descanso de 11h combinado com a equipe nos dias
      marcados assim em Dias especiais. Nao e erro, mas as horas que faltaram se lancam como extra.</div>
    <table><tbody>${l.slice().sort((a, b) => a.data.localeCompare(b.data)
        || String(a.nome).localeCompare(String(b.nome), 'pt-BR')).map(x => `<tr>
      <td style="width:200px"><strong>${esc(nomeP(x.pessoa_id, x.nome))}</strong></td>
      <td>${esc(x.texto)}</td></tr>`).join('')}
    </tbody></table></div>`;
}

function painelProblemas(d) {
  if (!d.problemas.length) return '<div class="vazio">Nenhum problema. A escala respeita todas as regras.</div>'
    + painelAcordos(d);
  // Erro e aviso da mesma regra em caixas separadas: juntos, a caixa
  // ficava vermelha e o aviso (Victor, domingo a mais) parecia erro
  // (23/12/2026). Chave "regra|nivel"; o erro vem antes do aviso.
  const porRegra = {};
  d.problemas.forEach(p => {
    const k = p.regra + '|' + (p.nivel === 'erro' ? 'erro' : 'aviso');
    (porRegra[k] = porRegra[k] || []).push(p);
  });
  const TITULO = {
    0: 'Dias em branco', 2: 'Regra 2 - 5x2: 5 dias e 2 folgas por semana',
    3: 'Regra 3 - 4x3: 4 dias e 3 folgas (2 seguidas + 1 separada)',
    4: 'Regra 4 - no maximo 6 dias seguidos', 5: 'Regra 5 - domingo de folga (fora do Salao: trabalha 3, folga 1)',
    6: 'Regra 6 - 11h de descanso entre jornadas', 7: 'Regra 7 - 35h em volta de folga unica',
    8: 'Regra 8 - gente no dia (abaixo do ideal)',
    9: 'Regra 9 - de ferias ou afastado nao entra', 10: 'Regra 10 - turno permitido para a pessoa',
    17: 'Regra 17 - cobertura em outra unidade',
    18: 'Regra 18 - folga compensatoria de quem trabalhou no feriado',
  };
  return Object.keys(porRegra).sort((a, b) => {
    const [ra, na] = a.split('|'), [rb, nb] = b.split('|');
    return (ra - rb) || (na === nb ? 0 : na === 'erro' ? -1 : 1);
  }).map(k => {
    const lista = porRegra[k];
    const r = k.split('|')[0];
    const erro = k.split('|')[1] === 'erro';
    return `<div class="tbox" style="margin-top:10px">
      <div style="padding:10px 14px;border-bottom:1px solid var(--borda);font-weight:700;
                  color:${erro ? 'var(--erro)' : 'var(--av-txt)'}">
        ${esc(TITULO[r] || 'Regra ' + r)}${!erro && porRegra[r + '|erro'] ? ' - avisos' : ''} &middot; ${lista.length}
        ${!erro && (r === '6' || r === '7') && podeSugerir() && typeof abrirPolimento === 'function'
          ? `<button class="btn-mini" style="float:right" onclick="abrirPolimento()"
               title="Procurar trocas de horario no mesmo dia que tiram avisos de descanso, sem gravar nada">procurar trocas</button>` : ''}</div>
      <table><tbody>${lista.slice(0, 60).map(x => `<tr>
        <td style="width:200px"><strong>${esc(x.pessoa || '')}</strong></td>
        <td>${esc(x.texto)}</td>
        <td style="width:1%;white-space:nowrap">${podeSugerir() && x.regra === 18 && x.fc_conferir
          ? `<button class="btn-mini" onclick="abrirConferenciaFeriado('${esc(x.fc_conferir)}')"
               title="Marcar quem foi e quem faltou no feriado">conferir quem foi</button>`
          : podeSugerir() && x.regra === 18 && x.pessoa_id
          ? `<button class="btn-mini" onclick="abrirEncaixeFC('${esc(x.pessoa_id)}')"
               title="Procurar o dia da folga compensatoria nesta escala, sem gravar nada">encaixar FC</button>`
          : podeSugerir() && x.nivel === 'erro' && x.pessoa_id
          ? `<button class="btn-mini" onclick="sugerirParaErro(${d.problemas.indexOf(x)})"
               title="Procurar trocas que resolvem este erro, sem gravar nada">sugerir solucao</button>`
          : ''}</td></tr>`).join('')}
        ${lista.length > 60 ? `<tr><td colspan="3" class="sub">e mais ${lista.length - 60}...</td></tr>` : ''}
      </tbody></table></div>`;
  }).join('') + painelAcordos(d);
}

function painelDiarias(d) {
  if (!d.diarias.length) return '<div class="vazio">Nenhuma diaria necessaria neste mes.</div>';
  const porCargo = {};
  d.diarias.forEach(x => {
    const k = x.cargo + ' | ' + x.rotulo;
    porCargo[k] = (porCargo[k] || 0) + x.faltam;
  });
  return `<div class="sub" style="margin-top:10px">Isto nao e erro: sao os postos que o quadro
      contratado nao cobre e que entram como <strong>diaria</strong>.</div>
    <div class="tbox" style="margin-top:8px"><table>
      <thead><tr><th>Cargo</th><th>Exigencia</th><th class="num">Diarias no periodo</th></tr></thead>
      <tbody>${Object.keys(porCargo).sort().map(k => {
        const [c, r] = k.split(' | ');
        return `<tr><td><strong>${esc(c)}</strong></td><td>${esc(r)}</td>
                    <td class="num falta">${porCargo[k]}</td></tr>`;
      }).join('')}
      <tr><td colspan="2"><strong>Total</strong></td>
          <td class="num falta"><strong>${d.diarias.reduce((a, x) => a + x.faltam, 0)}</strong></td></tr>
      </tbody></table></div>
    ${podeSugerir() ? `<details class="dia-a-dia" style="margin-top:10px" ${diaADiaAberto ? 'open' : ''}
      ontoggle="diaADiaAberto = this.open">
      <summary>Dia a dia, com sugestao de quem pode cobrir</summary>
      <div class="tbox" style="margin-top:8px"><table>
        <thead><tr><th>Dia</th><th>Cargo</th><th>Exigencia</th><th class="num">Diarias</th><th></th></tr></thead>
        <tbody>${d.diarias.map((x, i) => ({ x, i }))
          .sort((a, b) => a.x.data.localeCompare(b.x.data) || a.x.cargo.localeCompare(b.x.cargo, 'pt-BR'))
          .map(({ x, i }) => `<tr>
            <td>${DIAS[Regras.diaSemana(x.data)]} ${dataBR(x.data).slice(0, 5)}</td>
            <td><strong>${esc(x.cargo)}</strong></td><td>${esc(x.rotulo || '')}</td>
            <td class="num falta">${x.faltam}</td>
            <td style="width:1%;white-space:nowrap"><button class="btn-mini" onclick="sugerirParaDiaria(${i})"
              title="Procurar trocas que cobrem esta diaria com a equipe, sem gravar nada">sugerir solucao</button></td>
          </tr>`).join('')}</tbody></table></div>
    </details>` : ''}`;
}

// a lista dia a dia fica aberta entre um desenho e outro da tela
let diaADiaAberto = false;

// a sugestao mexe na grade (com o botao Aplicar): so para quem edita
function podeSugerir() {
  return ehAdmin && !!gradeVersao && typeof sugerirParaErro === 'function';
}

function trocarPincel(c) { pincel = c; pintar(); }

// a fileira de siglas comeca fechada: quem nao usa nem ve
let pincelAberto = false;
function alternarPincel() {
  pincelAberto = !pincelAberto;
  if (!pincelAberto) pincel = null;
  pintar();
}

/* ===================================================================
   IMPORTAR A SEMANA ANTERIOR

   A escala nova comeca no domingo 13/12/2026, mas as regras de 6 dias
   seguidos e de 11h/35h de descanso precisam saber o que a pessoa fez
   na semana de antes. Entao esses dias entram como IMPORTADOS: ficam
   na grade em cinza, nao se editam e nao contam na conta de folgas da
   semana - so seguram a virada.

   Entrada: uma linha por pessoa, o nome e depois os 7 codigos de
   domingo a sabado, separados por espaco, tab, virgula ou ponto e
   virgula. Copiar e colar da planilha funciona.
   =================================================================== */

function semAcento(t) {
  return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

function lerColagem(texto, domingo) {
  const pessoas = equipeDaJanela()
    .filter(naEscala);
  const porNome = {};
  pessoas.forEach(p => { porNome[semAcento(p.nome)] = p; });

  const codigos = new Set(TURNOS.filter(t => t.unidade_id === unidadeAtual).map(t => t.codigo));
  const linhas = [];
  const usados = new Set();

  String(texto || '').split(/\r?\n/).forEach(bruta => {
    const linha = bruta.trim();
    if (!linha) return;
    const partes = linha.split(/[\t;,]|\s{2,}|\s/).map(x => x.trim()).filter(Boolean);
    // os codigos ficam no fim: pega os ultimos 7 pedacos que sao codigo
    const cods = [], resto = partes.slice();
    while (resto.length && cods.length < 7) {
      const ult = resto[resto.length - 1].toUpperCase();
      if (!codigos.has(ult)) break;
      cods.unshift(resto.pop());
    }
    const achar = (txt) => {
      const chave = semAcento(txt);
      if (!chave) return null;
      if (porNome[chave]) return porNome[chave];
      const cand = pessoas.filter(p => semAcento(p.nome).startsWith(chave) && chave.length >= 4);
      return cand.length === 1 ? cand[0] : null;
    };

    let nome = resto.join(' ');
    let pessoa = achar(nome);
    let sobra = [];
    // Se nao achou, pode ser um codigo errado no meio ("M M XX M"): o
    // parser parou ali e jogou o resto para dentro do nome. Vai cortando
    // do fim ate achar a pessoa, e o que sobrou e o codigo que nao existe.
    if (!pessoa) {
      for (let k = resto.length - 1; k >= 1; k--) {
        const p2 = achar(resto.slice(0, k).join(' '));
        if (p2) { pessoa = p2; sobra = resto.slice(k); nome = resto.slice(0, k).join(' '); break; }
      }
    }

    linhas.push({
      bruta: linha, nome, pessoa,
      codigos: cods.map(c => c.toUpperCase()),
      erro: !nome ? 'linha sem nome'
          : !pessoa ? 'nao achei essa pessoa no cadastro'
          : sobra.length ? `nao reconheci o codigo "${sobra.filter(x => !codigos.has(x.toUpperCase())).join('", "') || sobra.join('", "')}"`
          : cods.length !== 7 ? `achei ${cods.length} codigo(s), precisa de 7 (domingo a sabado)`
          : usados.has(pessoa.id) ? 'essa pessoa aparece duas vezes'
          : null,
    });
    if (pessoa && !sobra.length && cods.length === 7) usados.add(pessoa.id);
  });

  const faltando = pessoas.filter(p => !usados.has(p.id));
  return { linhas, faltando, domingo };
}

function abrirImportar() {
  if (!ehAdmin) return;
  if (!gradeVersao) { toast('Crie a escala deste periodo primeiro.', 'erro'); return; }
  // domingo sugerido: o da semana anterior ao inicio da escala
  const ini = inicioDaEscala();
  let dom = ini;
  while (Regras.diaSemana(dom) !== 0) dom = Regras.maisDias(dom, 1);
  dom = Regras.maisDias(dom, -7);

  const cods = TURNOS.filter(t => t.unidade_id === unidadeAtual)
    .map(t => t.codigo).join(' ');

  modal('Importar a semana anterior', `
    <div class="campos">
      <div class="campo">
        <label>Domingo em que a semana comeca</label>
        <input type="date" id="imp-domingo" value="${dom}" onchange="verImportacao()">
      </div>
      <div class="campo largo">
        <label>Cole aqui, uma pessoa por linha</label>
        <textarea id="imp-texto" style="min-height:150px;font-family:ui-monospace,Menlo,monospace;font-size:14px"
                  oninput="verImportacao()"
                  placeholder="Adriana      F  F  A  A  F  A  A&#10;Breno Moreira   A  A  F  F  B  B  F"></textarea>
        <div class="sub">Nome e depois os 7 codigos, de domingo a sabado. Pode separar por
          espaco, tab ou ponto e virgula - colar direto da planilha funciona.
          Codigos desta unidade: <strong>${esc(cods)}</strong>.</div>
      </div>
      <div class="campo largo" id="imp-previa"></div>
    </div>
  `, `
    <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
    <button class="btn-pri" id="imp-ok" onclick="gravarImportacao()" disabled>Importar</button>
  `);
}

function verImportacao() {
  const texto = document.getElementById('imp-texto').value;
  const dom = document.getElementById('imp-domingo').value;
  const alvo = document.getElementById('imp-previa');
  const btn = document.getElementById('imp-ok');
  if (!texto.trim()) { alvo.innerHTML = ''; btn.disabled = true; return; }

  if (Regras.diaSemana(dom) !== 0) {
    alvo.innerHTML = `<div class="vazio aviso"><strong>${dataBR(dom)} nao e domingo.</strong>
      A semana do acordo vai de domingo a sabado.</div>`;
    btn.disabled = true; return;
  }

  const r = lerColagem(texto, dom);
  const bons = r.linhas.filter(l => !l.erro);
  const ruins = r.linhas.filter(l => l.erro);
  btn.disabled = !bons.length;

  const datas = []; for (let i = 0; i < 7; i++) datas.push(Regras.maisDias(dom, i));

  alvo.innerHTML = `
    <label>Conferencia</label>
    <div class="sub">${bons.length} pessoa(s) prontas${ruins.length ? `, <strong style="color:var(--erro)">${ruins.length} com problema</strong>` : ''}${
      r.faltando.length ? `, ${r.faltando.length} sem linha nenhuma` : ''}.</div>
    ${ruins.length ? `<div class="vazio aviso" style="margin-top:8px">
      ${ruins.map(l => `<div><strong>${esc(l.bruta.slice(0, 40))}</strong> — ${esc(l.erro)}</div>`).join('')}</div>` : ''}
    ${bons.length ? `<div class="tbox" style="margin-top:8px;max-height:240px">
      <table><thead><tr><th>Pessoa</th>${datas.map(d =>
        `<th class="num">${DIAS[Regras.diaSemana(d)]}<br>${d.slice(8)}</th>`).join('')}</tr></thead>
      <tbody>${bons.map(l => `<tr><td>${esc(nomeExibido(l.pessoa.nome))}</td>${
        l.codigos.map(c => { const t = turnoDe(c);
          return `<td class="num"><span class="cod" title="${esc(nomeTurno(c, true))}"
            style="background:${esc((t && t.cor) || CORES_AUSENCIA[c] || '#78857f')}">${esc(c)}</span></td>`;
        }).join('')}</tr>`).join('')}</tbody></table></div>` : ''}
    ${r.faltando.length ? `<div class="sub" style="margin-top:8px">Sem linha:
      ${r.faltando.map(p => esc(nomeExibido(p.nome))).join(', ')}. Elas ficam sem a semana
      anterior, e as regras de virada nao valem para elas.</div>` : ''}
  `;
}

async function gravarImportacao() {
  if (!(await garantirSessao())) return;
  const texto = document.getElementById('imp-texto').value;
  const dom = document.getElementById('imp-domingo').value;
  const r = lerColagem(texto, dom);
  const bons = r.linhas.filter(l => !l.erro);
  if (!bons.length) return;

  const linhas = [];
  bons.forEach(l => l.codigos.forEach((c, i) => linhas.push({
    versao_id: gradeVersao.id, funcionario_id: l.pessoa.id,
    data: Regras.maisDias(dom, i), codigo: c, origem: 'importado',
    atualizado_em: new Date().toISOString(),
  })));

  if (!(await guardarCopia('antes de importar semana anterior'))) return;

  const { error } = await sb.from('escala_dias')
    .upsert(comQuem(linhas), { onConflict: 'versao_id,funcionario_id,data' });
  if (error) { toast('Nao importou: ' + error.message, 'erro'); return; }
  registrar('Semana anterior importada', `semana de ${dataBR(dom)}: ${bons.length} pessoa(s), ${linhas.length} dia(s)`);

  fecharModal();
  toast(`${bons.length} pessoa(s) importadas.`, 'ok');
  recarregarGrade();
}

// ===================================================================
// COPIAS DE SEGURANCA
//
// escala_dias e sobrescrita no lugar: o gerador e a importacao
// reescrevem centenas de quadradinhos de uma vez e o que estava antes
// se perde (aconteceu com a Supervisao da semana de 13/12/2026). Antes
// de cada uma dessas duas operacoes a tela guarda a escala inteira da
// versao numa linha de escala_copias, e o botao "Copias" volta para
// qualquer uma delas. Guarda as COPIAS_GUARDADAS mais recentes.
// ===================================================================

const COPIAS_GUARDADAS = 12;     // por versao

// Tira a copia. Devolve true se pode seguir em frente.
async function guardarCopia(motivo, protegida) {
  if (!gradeVersao) return true;
  try {
    const ds = await sel('escala_dias', 'funcionario_id,data,codigo,origem'
        + (TEM_QUEM ? ',alterado_por,atualizado_em' : ''),
      q => q.eq('versao_id', gradeVersao.id).order('funcionario_id').order('data'));
    // lista enxuta, para a linha nao ficar gigante. Quem mudou e quando
    // vao junto, para o voltar devolver o dia com o nome de quem o fez.
    const dias = (ds || []).map(d => TEM_QUEM
      ? [d.funcionario_id, d.data, d.codigo, d.origem || 'gerador', d.alterado_por || null, d.atualizado_em || null]
      : [d.funcionario_id, d.data, d.codigo, d.origem || 'gerador']);
    const { data: nova, error } = await sb.from('escala_copias')
      .insert({ versao_id: gradeVersao.id, motivo: motivo, quantos: dias.length,
                dias: dias, protegida: !!protegida })
      .select('id').single();
    if (error) throw new Error(error.message);

    // A fila guarda as COPIAS_GUARDADAS mais recentes, mas a copia de um
    // setor aprovado nao entra na fila: ela e o que o gestor conferiu e
    // aprovou, e some so quando ele desfizer a aprovacao.
    const { data: todas } = await sb.from('escala_copias').select('id,protegida')
      .eq('versao_id', gradeVersao.id).order('criado_em', { ascending: false });
    const velhas = (todas || []).filter(x => !x.protegida)
      .slice(COPIAS_GUARDADAS).map(x => x.id);
    if (velhas.length) await sb.from('escala_copias').delete().in('id', velhas);
    return protegida ? (nova && nova.id) || true : true;
  } catch (e) {
    return confirm('Nao consegui guardar a copia de seguranca:\n\n'
      + (e.message || e)
      + '\n\nSeguir sem copia? Se o resultado nao prestar NAO vai ter como voltar.');
  }
}

// ===================================================================
// SETOR APROVADO
// -------------------------------------------------------------------
// Quando o gestor confere um setor e da por fechado, duas coisas
// acontecem: fica guardada uma copia protegida daquele momento (fora
// da fila das 12, para nao ser engolida pelas proximas geracoes), e o
// setor passa a vir DESMARCADO no gerador, com aviso se ele marcar.
// Sem isso uma geracao seguinte refazia calado um setor ja conferido.
// ===================================================================
function aprovacaoDe(setorId) {
  return (APROVADOS || []).find(x => x.setor_id === setorId) || null;
}

// Lista todos os setores com o estado de cada um, para aprovar ou
// liberar em qualquer vista - o botao no cabecalho da grade so aparece
// na vista Cobertura, e o Wagner trabalha na vista Semana.
function abrirAprovados() {
  if (!ehAdmin || !gradeVersao) return;
  const cargosU = cargosDaUnidade();
  const equipe = (equipeDaJanela() || []).filter(naEscala);
  const linhas = setoresDaUnidade().map(st => {
    const ids = cargosU.filter(c => c.setor_id === st.id).map(c => c.id);
    const n = equipe.filter(p => ids.includes(p.cargo_id)).length;
    if (!n) return '';
    const ap = aprovacaoDe(st.id);
    return `<tr>
      <td>${ap ? '' : `<input type="checkbox" class="ap-marca" value="${esc(st.id)}"
            onchange="contarAprovarMarcados()">`}</td>
      <td><strong>${esc(st.nome)}</strong><br><span class="sub">${n} pessoa${n === 1 ? '' : 's'}</span></td>
      <td>${ap
        ? `<span class="selo-ok">aprovado</span><br><span class="sub">${esc(quandoCopia(ap.aprovado_em))}${
            ap.observacao ? ' &middot; ' + esc(ap.observacao) : ''}</span>`
        : '<span class="sub">em aberto</span>'}</td>
      <td><button class="btn-mini" onclick="abrirAprovarSetor('${esc(st.id)}')"
            >${ap ? 'liberar' : 'aprovar'}</button></td>
    </tr>`;
  }).join('');
  // so conta quem aparece na tabela: setor sem gente nao vira linha
  const emAberto = setoresDaUnidade().filter(st => {
    if (aprovacaoDe(st.id)) return false;
    const ids = cargosU.filter(c => c.setor_id === st.id).map(c => c.id);
    return equipe.some(p => ids.includes(p.cargo_id));
  }).length;

  modal('Setores aprovados', `
    <p class="sub" style="line-height:1.6">Aprovar um setor <strong>nao tranca a grade</strong>:
    voce continua mexendo nos quadradinhos a mao. O que muda e que ele passa a vir
    <strong>desmarcado</strong> na tela de gerar, com pergunta antes de refazer, e fica
    guardada uma copia daquele momento que as proximas geracoes nao apagam.</p>
    <div class="tbox lista-setores"><table><thead><tr>
      <th></th><th>Setor</th><th>Como esta</th><th></th>
    </tr></thead><tbody>${linhas || '<tr><td colspan="4" class="vazio">Nenhum setor com gente cadastrada.</td></tr>'}</tbody></table></div>
    ${emAberto > 1 ? `
      <div class="campos" style="margin-top:12px">
        <div class="campo largo"><label>Para aprovar varios de uma vez</label>
          <div class="sub" style="line-height:1.6">Marque na primeira coluna e clique em
          <strong>Aprovar os marcados</strong>. Guardo <strong>uma copia so</strong>, deste
          momento, que serve para todos eles.</div></div>
        <div class="campo largo"><label>Quer anotar alguma coisa? (opcional)</label>
          <input id="ap-obs-v" maxlength="120" placeholder="ex.: conferido com o encarregado"></div>
        <div class="campo largo" id="ap-and-v"></div>
      </div>` : ''}
  `, `<button class="btn-sec" onclick="fecharModal()">Fechar</button>${
      emAberto > 1 ? `<button class="btn-pri" id="ap-ok-v" disabled
        onclick="aprovarMarcados()">Aprovar os marcados</button>` : ''}`);
  contarAprovarMarcados();
}

// liga/desliga o botao de aprovar varios e mostra quantos estao marcados
function contarAprovarMarcados() {
  const b = document.getElementById('ap-ok-v');
  if (!b) return;
  const n = [...document.querySelectorAll('.ap-marca')].filter(x => x.checked).length;
  b.disabled = !n;
  b.textContent = n ? `Aprovar os ${n} marcados` : 'Aprovar os marcados';
}

// Aprova varios setores de uma vez. Uma copia protegida so, deste momento,
// e todas as aprovacoes apontam para ela: sao a mesma foto da grade.
async function aprovarMarcados() {
  if (!ehAdmin || !gradeVersao) return;
  if (!(await garantirSessao())) return;
  const ids = [...document.querySelectorAll('.ap-marca')]
    .filter(x => x.checked).map(x => x.value);
  if (!ids.length) return;
  const nomes = ids.map(id => ((SETORES || []).find(x => x.id === id) || {}).nome || 'setor');
  const obs = (document.getElementById('ap-obs-v') || {}).value || null;
  const b = document.getElementById('ap-ok-v');
  const and = document.getElementById('ap-and-v');
  if (b) { b.disabled = true; b.textContent = 'guardando...'; }
  if (and) and.innerHTML = '<div class="sub">Guardando a copia...</div>';

  const copia = await guardarCopia('aprovado: ' + nomes.join(', '), true);
  if (!copia) { contarAprovarMarcados(); return; }

  const agora = new Date().toISOString();
  const { error } = await sb.from('escala_setores_aprovados').upsert(
    ids.map(id => ({
      versao_id: gradeVersao.id, setor_id: id,
      aprovado_em: agora,
      aprovado_por: quemSou(),
      copia_id: (typeof copia === 'string') ? copia : null,
      observacao: obs && obs.trim() ? obs.trim() : null,
    })), { onConflict: 'versao_id,setor_id' });

  if (error) {
    if (and) and.innerHTML = `<div class="vazio aviso"><strong>Nao consegui aprovar:</strong>
      ${esc(error.message)}<br><br>Se a mensagem fala de tabela que nao existe, falta rodar o
      <strong>SQL_ESCALA_APROVAR_SETOR.sql</strong> no Supabase.</div>`;
    contarAprovarMarcados();
    return;
  }
  registrar('Setor aprovado', nomes.join(', ') + (obs && obs.trim() ? ' - ' + obs.trim() : ''));
  fecharModal();
  toast(`${ids.length} setores aprovados: ${nomes.join(', ')}. A copia de hoje fica guardada.`, 'ok');
  recarregarGrade();
}

function abrirAprovarSetor(setorId) {
  if (!ehAdmin || !gradeVersao) return;
  const st = (SETORES || []).find(x => x.id === setorId);
  if (!st) return;
  const ap = aprovacaoDe(setorId);

  if (ap) {
    modal('Liberar o ' + esc(st.nome), `
      <div class="campos"><div class="campo largo"><div class="sub" style="line-height:1.6">
        O <strong>${esc(st.nome)}</strong> esta aprovado desde
        <strong>${esc(quandoCopia(ap.aprovado_em))}</strong>${
          ap.observacao ? ` (${esc(ap.observacao)})` : ''}.
        <br><br>Liberando, ele volta a vir marcado no gerador e pode ser refeito.
        <strong>A copia daquele dia continua guardada</strong> nas Copias de seguranca,
        da para voltar nela se o novo resultado nao prestar.
      </div></div></div>
    `, `<button class="btn-sec" onclick="fecharModal()">Cancelar</button>
        <button class="btn-pri" onclick="liberarSetor('${esc(setorId)}')">Liberar</button>`);
    return;
  }

  const n = (equipeDaJanela() || []).filter(naEscala).filter(p => {
    const c = cargosDaUnidade().find(g => g.id === p.cargo_id);
    return c && c.setor_id === setorId;
  }).length;

  modal('Aprovar o ' + esc(st.nome), `
    <div class="campos">
      <div class="campo largo"><div class="sub" style="line-height:1.6">
        Voce esta dando a escala do <strong>${esc(st.nome)}</strong>
        (${n} pessoa${n === 1 ? '' : 's'}) por <strong>fechada</strong> em
        ${dataBR(gradeVersao.data_inicio)} a ${dataBR(gradeVersao.data_fim)}.
        <br><br>Dois efeitos: guardo uma <strong>copia deste momento</strong>, que nao
        e apagada pelas proximas geracoes, e o setor passa a vir
        <strong>desmarcado</strong> na tela de gerar - se voce marcar de novo, eu aviso
        antes de refazer.
        <br><br>Os quadradinhos continuam editaveis a mao: aprovar nao tranca a grade,
        protege contra uma geracao desavisada.
      </div></div>
      <div class="campo largo"><label>Quer anotar alguma coisa? (opcional)</label>
        <input id="ap-obs" maxlength="120" placeholder="ex.: conferido com o encarregado, 09/12"></div>
      <div class="campo largo" id="ap-and"></div>
    </div>
  `, `<button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" id="ap-ok" onclick="aprovarSetor('${esc(setorId)}')">Aprovar</button>`);
}

async function aprovarSetor(setorId) {
  if (!ehAdmin || !gradeVersao) return;
  if (!(await garantirSessao())) return;
  const obs = (document.getElementById('ap-obs') || {}).value || null;
  const st = (SETORES || []).find(x => x.id === setorId) || {};
  const ok = document.getElementById('ap-ok');
  const and = document.getElementById('ap-and');
  if (ok) { ok.disabled = true; ok.textContent = 'guardando...'; }
  if (and) and.innerHTML = '<div class="sub">Guardando a copia...</div>';

  const copia = await guardarCopia('aprovado: ' + (st.nome || 'setor'), true);
  if (!copia) { if (ok) { ok.disabled = false; ok.textContent = 'Aprovar'; } return; }

  const { error } = await sb.from('escala_setores_aprovados').upsert({
    versao_id: gradeVersao.id, setor_id: setorId,
    aprovado_em: new Date().toISOString(),
    aprovado_por: quemSou(),
    copia_id: (typeof copia === 'string') ? copia : null,
    observacao: obs && obs.trim() ? obs.trim() : null,
  }, { onConflict: 'versao_id,setor_id' });

  if (error) {
    if (and) and.innerHTML = `<div class="vazio aviso"><strong>Nao consegui aprovar:</strong>
      ${esc(error.message)}<br><br>Se a mensagem fala de tabela que nao existe, falta rodar o
      <strong>SQL_ESCALA_APROVAR_SETOR.sql</strong> no Supabase.</div>`;
    if (ok) { ok.disabled = false; ok.textContent = 'Aprovar'; }
    return;
  }
  registrar('Setor aprovado', (st.nome || 'setor') + (obs && obs.trim() ? ' - ' + obs.trim() : ''));
  fecharModal();
  toast(`${st.nome || 'Setor'} aprovado. A copia de hoje fica guardada.`, 'ok');
  recarregarGrade();
}

async function liberarSetor(setorId) {
  if (!ehAdmin || !gradeVersao) return;
  if (!(await garantirSessao())) return;
  const { error } = await sb.from('escala_setores_aprovados').delete()
    .eq('versao_id', gradeVersao.id).eq('setor_id', setorId);
  if (error) { toast('Nao consegui liberar: ' + error.message, 'erro'); return; }
  registrar('Setor liberado', ((SETORES || []).find(x => x.id === setorId) || {}).nome || 'setor');
  fecharModal();
  toast('Setor liberado. Ele volta a vir marcado no gerador.', 'ok');
  recarregarGrade();
}

function quandoCopia(iso) {
  const d = new Date(iso);
  const z = n => String(n).padStart(2, '0');
  return `${z(d.getDate())}/${z(d.getMonth() + 1)} as ${z(d.getHours())}:${z(d.getMinutes())}`;
}

async function abrirCopias() {
  if (!ehAdmin || !gradeVersao) return;
  modal('Copias de seguranca', '<div class="vazio">Carregando...</div>',
        '<button class="btn-sec" onclick="fecharModal()">Fechar</button>');

  const { data, error } = await sb.from('escala_copias')
    .select('id,criado_em,motivo,quantos,protegida')
    .eq('versao_id', gradeVersao.id).order('criado_em', { ascending: false });

  if (error) {
    document.getElementById('modal-conteudo').innerHTML =
      `<div class="vazio aviso"><strong>Nao consegui ler as copias:</strong> ${esc(error.message)}
       <br><br>Se a mensagem fala de tabela que nao existe, falta rodar o
       <strong>SQL_HISTORICO_ESCALA.sql</strong> no Supabase.</div>`;
    return;
  }

  const lista = data || [];
  document.getElementById('modal-conteudo').innerHTML = `
    <p class="sub">Toda vez que voce manda <strong>gerar</strong> ou <strong>importar</strong>,
    a escala de ${esc(rotuloPeriodo())} e guardada inteira antes de ser mexida.
    Voltar para uma copia desfaz tudo o que aconteceu depois dela.
    As marcadas <span class="selo-ok">guardada</span> sao de setor aprovado: elas
    <strong>nao somem</strong> com o tempo, ficam ate voce liberar o setor.</p>
    ${!lista.length ? `<div class="vazio">Ainda nao existe copia desta escala.
       A primeira vai ser tirada na proxima vez que voce gerar ou importar.</div>` : `
    <div class="tbox"><table><thead><tr>
      <th>Quando</th><th>Antes de que</th><th class="num">Quadradinhos</th><th></th>
    </tr></thead><tbody>
      ${lista.map(c => `<tr>
        <td><strong>${esc(quandoCopia(c.criado_em))}</strong></td>
        <td>${esc(c.motivo || '-')}${c.protegida
          ? ' <span class="selo-ok">guardada</span>' : ''}</td>
        <td class="num">${c.quantos}</td>
        <td><button class="btn-mini" id="cp-${esc(c.id)}"
              onclick="voltarCopia('${esc(c.id)}','${esc(quandoCopia(c.criado_em))}')">voltar
            </button></td>
      </tr>`).join('')}
    </tbody></table></div>`}`;
}

// ===================================================================
// HISTORICO: quem mudou o que, e quando (escala_historico)
// ===================================================================
let HISTORICO = [];

async function abrirHistorico() {
  if (!ehAdmin) return;
  modal('Historico', '<div class="vazio">Carregando...</div>',
        '<button class="btn-sec" onclick="fecharModal()">Fechar</button>');
  const { data, error } = await sb.from('escala_historico')
    .select('criado_em,usuario,acao,detalhe,versao_id')
    .eq('unidade_id', unidadeAtual).order('criado_em', { ascending: false }).limit(1000);
  if (error) {
    document.getElementById('modal-conteudo').innerHTML =
      `<div class="vazio aviso"><strong>Nao consegui ler o historico:</strong> ${esc(error.message)}
       <br><br>Se a mensagem fala de tabela que nao existe, falta rodar o
       <strong>SQL_ESCALA_QUEM_MUDOU.sql</strong> no Supabase.</div>`;
    return;
  }
  HISTORICO = data || [];
  document.getElementById('modal-conteudo').innerHTML = `
    <p class="sub">Tudo o que foi gravado na escala e no cadastro desta unidade, do mais novo
      para o mais antigo. O registro comecou em 30/12/2026: o que foi feito antes nao aparece.</p>
    <div class="campos">
      <div class="campo"><label>Mostrar</label>
        <select id="hist-qual" onchange="pintarHistorico()">
          <option value="esta">Esta escala e o cadastro</option>
          <option value="escala">So esta escala</option>
          <option value="cadastro">So o cadastro</option>
          <option value="tudo">Tudo, de todas as escalas</option>
        </select></div>
      <div class="campo"><label>Procurar (pessoa, quem fez, data...)</label>
        <input id="hist-busca" oninput="pintarHistorico()" placeholder="ex.: Delymar, 10/01, Victor"></div>
    </div>
    <div id="hist-lista"></div>`;
  pintarHistorico();
}

function pintarHistorico() {
  const alvo = document.getElementById('hist-lista');
  if (!alvo) return;
  const qual = (document.getElementById('hist-qual') || {}).value || 'esta';
  const sem = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const busca = sem((document.getElementById('hist-busca') || {}).value || '').trim();
  const v = gradeVersao ? gradeVersao.id : null;
  const lista = HISTORICO.filter(h =>
    (qual === 'tudo' || (qual === 'cadastro' ? !h.versao_id
      : qual === 'escala' ? h.versao_id === v : (!h.versao_id || h.versao_id === v)))
    && (!busca || sem([quandoCopia(h.criado_em), h.usuario, h.acao, h.detalhe].join(' ')).includes(busca)));
  alvo.innerHTML = !lista.length
    ? '<div class="vazio">Nada registrado com esse filtro.</div>'
    : `<div class="tbox" style="max-height:60vh"><table><thead><tr>
        <th>Quando</th><th>Quem</th><th>O que</th><th>Detalhe</th>
      </tr></thead><tbody>
      ${lista.slice(0, 400).map(h => `<tr>
        <td style="white-space:nowrap">${esc(quandoCopia(h.criado_em))}</td>
        <td><strong>${esc(h.usuario || '-')}</strong></td>
        <td>${esc(h.acao)}</td>
        <td class="sub" style="max-width:520px">${esc(h.detalhe || '')}</td>
      </tr>`).join('')}
      </tbody></table></div>
      ${lista.length > 400 ? `<p class="sub">Mostrando 400 de ${lista.length}. Use o Procurar para achar o resto.</p>` : ''}`;
}

async function voltarCopia(id, quando) {
  if (!ehAdmin || !gradeVersao) return;
  if (!confirm(`Voltar a escala de ${rotuloPeriodo()} para como estava em ${quando}?\n\n`
    + 'Tudo o que foi mexido depois disso se perde.\n'
    + 'Antes de voltar eu guardo uma copia de como esta agora, da para refazer.')) return;
  if (!(await garantirSessao())) return;

  const btn = document.getElementById('cp-' + id);
  if (btn) { btn.disabled = true; btn.textContent = 'voltando...'; }
  const solta = () => { if (btn) { btn.disabled = false; btn.textContent = 'voltar'; } };

  if (!(await guardarCopia('antes de voltar para ' + quando))) { solta(); return; }

  const { data, error } = await sb.from('escala_copias').select('dias').eq('id', id).single();
  if (error) { toast('Nao consegui ler a copia: ' + error.message, 'erro'); solta(); return; }

  const agora = new Date().toISOString();
  // o dia volta com o nome e a hora de quem o fez, quando a copia tem
  const linhas = (data.dias || []).map(d => Object.assign({
    versao_id: gradeVersao.id, funcionario_id: d[0], data: d[1],
    codigo: d[2], origem: d[3] || 'gerador', atualizado_em: d[5] || agora,
  }, TEM_QUEM ? { alterado_por: d.length > 4 ? d[4] : quemSou() } : {}));

  // 1) poe de volta o que a copia tinha
  for (let i = 0; i < linhas.length; i += 400) {
    const r = await sb.from('escala_dias')
      .upsert(linhas.slice(i, i + 400), { onConflict: 'versao_id,funcionario_id,data' });
    if (r.error) { toast('Nao voltou: ' + r.error.message, 'erro'); solta(); return; }
  }

  // 2) apaga o que foi criado depois da copia e nao existia nela
  const naCopia = new Set(linhas.map(l => l.funcionario_id + '|' + l.data));
  const sobrando = {};
  Object.keys(GRADE).concat(Object.keys(IMPORTADOS))
    .filter(k => !naCopia.has(k))
    .forEach(k => {
      const c = k.lastIndexOf('|');
      (sobrando[k.slice(0, c)] = sobrando[k.slice(0, c)] || []).push(k.slice(c + 1));
    });
  for (const pid of Object.keys(sobrando)) {
    const r = await sb.from('escala_dias').delete()
      .eq('versao_id', gradeVersao.id).eq('funcionario_id', pid).in('data', sobrando[pid]);
    if (r.error) { toast('Voltou, mas sobrou dia novo: ' + r.error.message, 'erro'); break; }
  }

  registrar('Voltou para uma copia', `como estava em ${quando}`);
  fecharModal();
  toast(`Escala de volta como estava em ${quando}.`, 'ok');
  recarregarGrade();
}

// ===================================================================
// GERADOR AUTOMATICO
//
// A conta pesada mora em escala-gerador.js (modelo + HiGHS num
// Worker). Aqui e so a tela: escolher as opcoes, acompanhar setor por
// setor, conferir o resultado e gravar.
// ===================================================================

let GERANDO = null;     // { setores:[{...}], dias:{}, parando:false }

function abrirGerador() {
  if (!ehAdmin || !gradeVersao) return;

  const ini = inicioDaEscala(), fim = ultimoDia();
  if (ini > fim) { toast('Este mes ja esta todo fechado pela escala anterior.', 'erro'); return; }

  const setores = setoresDaUnidade();
  const pessoas = equipeDaJanela()
    .filter(naEscala);
  const cargosU = cargosDaUnidade();
  const porSetor = setores.map(st => {
    const ids = cargosU.filter(c => c.setor_id === st.id).map(c => c.id);
    return { st, n: pessoas.filter(p => ids.includes(p.cargo_id)).length };
  });
  const semGente = porSetor.filter(x => !x.n).length;

  // dias ja preenchidos a mao dentro da janela
  const aMao = Object.keys(GRADE).filter(k => {
    const iso = k.slice(k.lastIndexOf('|') + 1);
    return iso >= ini && iso <= fim;
  }).length;

  const faixa = faixaImportada();

  // dias especiais dentro da janela: da para trava-los, para o gerador
  // refazer a semana em volta sem tocar no que ja foi combinado com a
  // equipe (24 e 25/12, por exemplo)
  const especiaisJanela = (ESPECIAIS || [])
    .filter(e => e.unidade_id === unidadeAtual && e.data >= ini && e.data <= fim)
    .sort((a, b) => a.data.localeCompare(b.data));

  modal('Gerar a escala', `
    <div class="campos">
      <div class="campo largo">
        <div class="sub" style="line-height:1.6">
          Vou montar <strong>${dataBR(ini)} a ${dataBR(fim)}</strong>, um setor por vez,
          respeitando as mesmas regras que o validador cobra: folgas da semana,
          no maximo 6 dias seguidos, 11h entre turnos, 35h em volta da folga unica,
          domingo de folga no periodo e os turnos permitidos de cada pessoa.
          ${faixa ? `Os dias de ${dataBR(faixa.de)} a ${dataBR(faixa.ate)} vieram da
            escala anterior e nao sao tocados.` : ''}
          Onde nao houver gente suficiente, <strong>a falta vira diaria</strong> em vez de erro.
        </div>
      </div>

      ${aMao ? `<div class="campo largo">
        <label>O que ja esta preenchido de ${dataBR(ini)} a ${dataBR(fim)}</label>
        <select id="g-manuais">
          <option value="manter">Manter como esta (so preencho o que estiver vazio)</option>
          <option value="refazer">Refazer (nos setores que eu marcar abaixo)</option>
        </select>
        <div class="sub">Ja ha ${aMao} quadradinho(s) preenchido(s) nesse periodo
          (cada pessoa x cada dia conta um). Se tudo ja estiver preenchido e voce
          escolher <em>Manter</em>, nao sobra nada para eu gerar.</div>
      </div>` : ''}

      <div class="campo">
        <label>Gerar a partir de</label>
        <input type="date" id="g-de" value="${ini}" min="${ini}" max="${fim}">
        <div class="sub">Dia em que eu comeco a decidir. Tudo que estiver
          <strong>antes</strong> dessa data fica como esta, mesmo em <em>Refazer</em> -
          mas continua valendo para as regras (folga da semana, teto de domingo,
          nao repetir o dia da folga). Unica excecao: quadradinho que contradiz
          <strong>ferias ou afastamento</strong> do cadastro eu acerto em qualquer
          data, porque ali nao estou decidindo nada - so gravando o que a tela ja
          mostra.</div>
        <label class="check" style="margin-top:10px">
          <input type="checkbox" id="g-poupa" checked>
          <span>Nao mexer no que eu marquei <strong>a mao</strong>${
            MANUAIS.size ? ` (${MANUAIS.size} quadradinho${MANUAIS.size > 1 ? 's' : ''})` : ''}</span>
        </label>
        <div class="sub">Vale em <em>Refazer</em>, em qualquer data. O que voce clicou na
          grade fica; o resto o gerador refaz em volta.${TRAVADOS.size
            ? ` Os ${TRAVADOS.size} dia(s) com cadeado ficam sempre, com ou sem esta marca.` : ''}</div>
      </div>

      ${especiaisJanela.length ? `<div class="campo largo">
        <label>Nao mexer nestes dias</label>
        <div style="display:flex;flex-wrap:wrap;gap:12px;padding-top:4px">
          ${especiaisJanela.map(e => `<label class="check" style="font-size:15px">
            <input type="checkbox" class="g-trava" value="${esc(e.data)}">
            <span>${dataBR(e.data).slice(0, 5)} ${esc(e.descricao || '')}</span>
          </label>`).join('')}
        </div>
        <div class="sub" style="margin-top:4px">O dia marcado fica exatamente como esta
          na grade, para todo mundo dos setores que eu gerar - quem trabalha e quem
          folga. O resto do periodo eu refaco em volta dele.</div>
      </div>` : ''}

      <div class="campo">
        <label>Tempo maximo por setor</label>
        <select id="g-tempo">
          <option value="10">10 segundos (rapido)</option>
          <option value="30" selected>30 segundos</option>
          <option value="90">90 segundos (melhor resultado)</option>
          <option value="180">3 minutos (bloco grande)</option>
        </select>
        <div class="sub">Se o tempo acabar, fico com a melhor escala que achei ate ali.</div>
      </div>

      <div class="campo largo">
        <label>Setores a gerar</label>
        <div style="display:flex;flex-wrap:wrap;gap:12px;padding-top:4px">
          ${porSetor.filter(x => x.n).map(x => {
            const ap = aprovacaoDe(x.st.id);
            return `<label class="check" style="font-size:15px"
                      title="${ap ? 'Aprovado em ' + esc(quandoCopia(ap.aprovado_em)) : ''}">
              <input type="checkbox" class="g-setor" value="${esc(x.st.id)}"
                ${ap ? '' : 'checked'} ${ap ? `data-aprovado="${esc(x.st.nome)}"` : ''}>
              <span>${esc(x.st.nome)} (${x.n})${ap ? ' <em>aprovado</em>' : ''}</span>
            </label>`;
          }).join('') || 'nenhum setor com gente cadastrada'}
        </div>
        <div class="sub" style="margin-top:4px">Desmarque o que nao quiser refazer agora.
          O que ficar de fora nao e tocado.
          ${semGente ? `${semGente} setor(es) sem ninguem cadastrado ja ficam de fora.` : ''}
          ${(APROVADOS || []).length ? `<br><strong>Setor aprovado ja vem desmarcado.</strong>
            Se voce marcar, eu pergunto antes de refazer.` : ''}</div>
      </div>

      <div class="campo largo" id="g-andamento"></div>
    </div>
  `, `
    <button class="btn-sec" onclick="fecharGerador()">Cancelar</button>
    <button class="btn-pri" id="g-ok" onclick="rodarGerador()">Gerar</button>
  `);
}

function fecharGerador() {
  if (GERANDO) GERANDO.parando = true;
  Gerador.fecharWorker();
  GERANDO = null;
  fecharModal();
}

// marcados = ids dos setores que o usuario mandou gerar. "Refazer" so vale
// para a gente desses setores; quem ficou de fora continua intocado.
function contextoGerador(manuais, marcados, de, poupa, travados) {
  const ini = inicioDaEscala(), fim = ultimoDia();
  // dia a partir do qual o gerador pode decidir; antes disso, o que esta
  // na grade e lei - serve para travar a semana montada a mao
  const aPartirDe = (de && de >= ini && de <= fim) ? de : ini;
  const cargosU = cargosDaUnidade();
  const setorDaPessoa = {};
  equipeDaJanela().forEach(p => {
    const c = cargosU.find(g => g.id === p.cargo_id);
    setorDaPessoa[p.id] = c ? c.setor_id : null;
  });
  const vaiRefazer = (pid, iso) => manuais === 'refazer'
    && iso >= aPartirDe
    // o que o usuario marcou a mao fica, se ele pediu
    && !(poupa && MANUAIS.has(pid + '|' + iso))
    // dia com cadeado fica sempre, pedindo ou nao
    && !TRAVADOS.has(pid + '|' + iso)
    // dia travado na janela do gerador: fica como esta
    && !(travados && travados.has(iso))
    && (!marcados || marcados.has(setorDaPessoa[pid]));

  // tudo que o gerador NAO pode mexer
  const fixos = Object.assign({}, PREFIXO, IMPORTADOS);
  Object.keys(GRADE).forEach(k => {
    const corte = k.lastIndexOf('|');
    const iso = k.slice(corte + 1);
    if (iso < ini || iso > fim) return;
    if (!vaiRefazer(k.slice(0, corte), iso)) fixos[k] = GRADE[k];
  });
  // Ferias e afastamento vencem tudo: o dia do periodo ja chega decidido,
  // e nem o "refazer" nem o que estava na grade mudam isso.
  equipeDaJanela().forEach(p => {
    Regras.listaDeDatas(ini, fim).forEach(iso => {
      const cod = Regras.afastadoEm(p, iso);
      if (cod) fixos[p.id + '|' + iso] = cod;
    });
  });
  return {
    pessoas: equipeDaJanela(),
    turnos: TURNOS.filter(t => t.unidade_id === unidadeAtual),
    cargos: cargosU,
    setores: SETORES.filter(x => x.unidade_id === unidadeAtual),
    cobertura: COBERTURA.filter(c => cargosU.some(g => g.id === c.cargo_id)),
    feriados: FERIADOS.filter(f => f.unidade_id === unidadeAtual),
    especiais: ESPECIAIS.filter(e => e.unidade_id === unidadeAtual),
    dispensas: dispensasDaEscala(),
    coberturas: coberturasDoPeriodo(),
    // cobertura entre unidades: quem vem cobrir aqui (ja decidido na
    // escala da casa dela) e quem daqui vai cobrir folga la
    visitas: VISITAS.map(v => ({ cargo_id: v.cargo_id, data: v.data, turno: v.turno })),
    saidas: SAIDAS,
    fixos, inicio: ini, fim,
  };
}

// Setor a setor so funciona enquanto cada setor fecha sozinho. Uma
// cobertura do item 10 que leva gente de um setor para outro amarra os
// dois: a mesma pessoa aparece nas duas contas, e resolver separado
// deixaria ela trabalhando em dois lugares no mesmo dia. Entao os
// setores ligados por cobertura viram UM bloco so.
//
// O mesmo vale para o "quem mais pode cobrir" (cargos_extra) quando o
// substituto vem de outro setor: a recepcionista que responde pela
// supervisao aparece nas duas contas.
function agruparSetores(setores, ctx) {
  const idDoSetor = {};
  (ctx.cargos || []).forEach(c => { idDoSetor[c.id] = c.setor_id; });
  const pai = {};
  setores.forEach(st => { pai[st.id] = st.id; });
  const raiz = (x) => { while (pai[x] !== x) x = pai[x]; return x; };
  const juntar = (a, b) => {
    if (!(a in pai) || !(b in pai)) return;
    const ra = raiz(a), rb = raiz(b);
    if (ra !== rb) pai[rb] = ra;
  };

  (ctx.coberturas || []).forEach(cb => {
    if (cb.historico) return;        // dias ja trabalhados: nao junta setores
    const p = (ctx.pessoas || []).find(x => x.id === cb.funcionario_id);
    if (!p) return;
    juntar(idDoSetor[p.cargo_id], idDoSetor[cb.cargo_id]);
  });

  (ctx.cobertura || []).forEach(c => {
    (c.cargos_extra || []).forEach(origem => {
      juntar(idDoSetor[c.cargo_id], idDoSetor[origem]);
    });
  });

  const blocos = {};
  setores.forEach(st => { (blocos[raiz(st.id)] = blocos[raiz(st.id)] || []).push(st); });
  return Object.keys(blocos).map(k => {
    const grupo = blocos[k];
    return { ids: grupo.map(x => x.id), nome: grupo.map(x => x.nome).join(' + ') };
  });
}

// Setores NAO marcados que estao ligados aos marcados por alguem que
// cobre os dois. Gerar um lado sozinho desfaz a cobertura do outro:
// caso de 22/12/2026, a Recepcao de janeiro gerada sozinha tirou a
// Andreia das folgas do Francisco e a Supervisao ganhou 2 diarias.
// So conta ligacao que ainda vale a partir de `de` (a Andreia deixa de
// cobrir a Supervisao em 07/01). Devolve [{id, nome, motivo}].
function setoresLigadosFora(marcados, ctx, de) {
  const setores = setoresDaUnidade();
  const nomeSetor = {};
  setores.forEach(s => { nomeSetor[s.id] = s.nome; });
  const idDoSetor = {}, nomeCargo = {};
  (ctx.cargos || []).forEach(c => { idDoSetor[c.id] = c.setor_id; nomeCargo[c.id] = c.nome; });
  const nomePessoa = (id) => ((ctx.pessoas || []).find(p => p.id === id) || {}).nome || '';

  // arestas: [setorA, setorB, quem]
  const arestas = [];
  (ctx.coberturas || []).forEach(cb => {
    if (cb.historico) return;
    if (cb.data_fim && de && cb.data_fim < de) return;
    const p = (ctx.pessoas || []).find(x => x.id === cb.funcionario_id);
    if (!p) return;
    arestas.push([idDoSetor[p.cargo_id], idDoSetor[cb.cargo_id], p.nome]);
  });
  const vistos = {};
  (ctx.cobertura || []).forEach(c => {
    if (c.extra_ate && de && c.extra_ate < de) return;
    (c.cargos_extra || []).forEach(origem => {
      const quem = (c.extra_pessoas && c.extra_pessoas.length)
        ? c.extra_pessoas.map(nomePessoa).filter(Boolean).join(', ')
        : 'quem e da ' + (nomeCargo[origem] || 'outro cargo');
      const k = c.cargo_id + '|' + origem + '|' + quem;
      if (vistos[k]) return;
      vistos[k] = 1;
      arestas.push([idDoSetor[c.cargo_id], idDoSetor[origem], quem]);
    });
  });

  // vai puxando ate nao sobrar ligacao (A liga B, B liga C)
  const dentro = new Set(marcados);
  const fora = [];
  let mudou = true;
  while (mudou) {
    mudou = false;
    arestas.forEach(([a, b, quem]) => {
      if (!a || !b || a === b || !(a in nomeSetor) || !(b in nomeSetor)) return;
      const [de1, para] = dentro.has(a) && !dentro.has(b) ? [a, b]
        : dentro.has(b) && !dentro.has(a) ? [b, a] : [null, null];
      if (!para) return;
      dentro.add(para);
      // todo mundo que liga os dois, nao so o primeiro achado
      const todos = [...new Set(arestas
        .filter(([x, y]) => (x === de1 && y === para) || (x === para && y === de1))
        .map(e => e[2]).filter(Boolean))];
      fora.push({ id: para, nome: nomeSetor[para],
        motivo: `${nomeSetor[para]} esta ligada a ${nomeSetor[de1]}`
          + (todos.length ? ` (${todos.join(' e ')} ${todos.length > 1 ? 'cobrem' : 'cobre'} as duas)` : '') });
      mudou = true;
    });
  }
  return fora;
}

async function rodarGerador() {
  const btn = document.getElementById('g-ok');
  const alvo = document.getElementById('g-andamento');
  const manuais = (document.getElementById('g-manuais') || {}).value || 'manter';
  const de = (document.getElementById('g-de') || {}).value || inicioDaEscala();
  const poupa = !!(document.getElementById('g-poupa') || {}).checked;
  const segundos = Number((document.getElementById('g-tempo') || {}).value || 30);
  btn.disabled = true;
  btn.textContent = 'Gerando...';

  let caixas = [...document.querySelectorAll('.g-setor')].filter(i => i.checked);
  const marcados = new Set(caixas.map(i => i.value));
  if (!marcados.size) { toast('Marque ao menos um setor.', 'erro'); btn.disabled = false;
    btn.textContent = 'Gerar'; return; }

  // setor ligado a outro por quem cobre os dois: vai junto, senao a
  // cobertura do que ficou de fora se perde (ver setoresLigadosFora)
  const ligados = setoresLigadosFora(marcados,
    contextoGerador(manuais, marcados, de, poupa, null), de);
  if (ligados.length) {
    if (!confirm('Para nao desfazer quem cobre quem, preciso gerar junto:\n\n'
        + ligados.map(l => '- ' + l.motivo).join('\n')
        + '\n\nGerando so o que voce marcou, essa cobertura se perde e vira diaria.\n\n'
        + 'Gerar ' + (ligados.length === 1 ? 'esse setor' : 'esses setores') + ' junto?')) {
      btn.disabled = false; btn.textContent = 'Gerar'; return;
    }
    ligados.forEach(l => {
      marcados.add(l.id);
      const cx = [...document.querySelectorAll('.g-setor')].find(i => i.value === l.id);
      if (cx) cx.checked = true;
    });
    caixas = [...document.querySelectorAll('.g-setor')].filter(i => i.checked);
  }

  // setor aprovado marcado de novo: pergunta antes de refazer. A copia
  // da aprovacao continua guardada, mas o gestor tem de querer.
  const refeitos = caixas.filter(i => i.dataset.aprovado).map(i => i.dataset.aprovado);
  if (refeitos.length && !confirm(
      'Voce aprovou ' + (refeitos.length === 1 ? 'o setor ' : 'os setores ')
      + refeitos.join(', ') + ' e marcou para gerar de novo.\n\n'
      + 'Gerando, a escala conferida se perde e vira outra.\n'
      + 'A copia da aprovacao fica guardada nas Copias de seguranca, da para voltar.\n\n'
      + 'Refazer mesmo assim?')) {
    btn.disabled = false; btn.textContent = 'Gerar'; return;
  }

  const travados = new Set([...document.querySelectorAll('.g-trava')]
    .filter(i => i.checked).map(i => i.value));
  const ctx = contextoGerador(manuais, marcados, de, poupa, travados);
  const setores = agruparSetores(setoresDaUnidade().filter(st => marcados.has(st.id)), ctx);
  GERANDO = { setores: [], dias: {}, travadas: [], parando: false, ctx, marcados, de, manuais };

  const pintarAndamento = () => {
    if (!GERANDO || !alvo) return;
    alvo.innerHTML = `<label>Andamento</label>
      <div class="tbox" style="max-height:260px"><table>
        <thead><tr><th>Setor</th><th class="num">Pessoas</th><th>Resultado</th>
          <th class="num">Diarias</th><th class="num">Tempo</th></tr></thead>
        <tbody>${GERANDO.setores.map(x => `<tr>
          <td>${esc(x.nome)}</td>
          <td class="num">${x.pessoas}</td>
          <td>${x.erro ? `<span style="color:var(--erro)">${esc(x.erro)}</span>`
               : x.estado === 'rodando' ? 'pensando...'
               : x.aviso ? `${esc(x.estado)}<br>
                   <span style="color:var(--av-txt)">${esc(x.aviso)}</span>`
               : esc(x.estado)}</td>
          <td class="num">${x.diarias == null ? '' : x.diarias}</td>
          <td class="num">${x.ms == null ? '' : (x.ms / 1000).toFixed(1) + 's'}</td>
        </tr>`).join('')}</tbody></table></div>`;
  };

  for (const st of setores) {
    if (!GERANDO || GERANDO.parando) return;
    let modelo;
    try {
      modelo = Gerador.montar(ctx, st.ids);
    } catch (e) {
      GERANDO.setores.push({ nome: st.nome, pessoas: 0, erro: 'nao montou: ' + e.message });
      pintarAndamento(); continue;
    }
    if (!modelo.ativos.length) continue;          // setor sem ninguem: nada a fazer

    (modelo.travadas || []).forEach(t => GERANDO.travadas.push(t));
    const linha = { nome: st.nome, pessoas: modelo.ativos.length, estado: 'rodando' };
    GERANDO.setores.push(linha);
    pintarAndamento();
    await new Promise(r => setTimeout(r, 30));    // deixa a tela desenhar

    try {
      const sol = await Gerador.resolver(modelo.lp, segundos);
      if (!GERANDO || GERANDO.parando) return;
      linha.ms = sol.ms || 0;
      const achou = /optimal|feasible|time limit/i.test(sol.Status || '')
                 && Object.keys(sol.Columns).length;
      if (!achou) {
        linha.estado = 'nao fechou';
        linha.erro = motivoSemSolucao(sol.Status, modelo);
        // nenhuma regra e impossivel sozinha: em vez de chutar, procura
        // de verdade qual familia de regras esta travando (ver
        // Gerador.porQueNaoFecha). Leva decimos de segundo por bloco.
        let achado = null;
        if (/infeasible/i.test(sol.Status || '') && !linhaImpossivel(modelo)) {
          linha.erro = 'nao fechou. Procurando a causa...';
          pintarAndamento();
          achado = await Gerador.porQueNaoFecha(modelo, 5);
          if (!GERANDO || GERANDO.parando) return;
          if (achado) linha.erro = explicaFamilia(achado, modelo);
        }
        // Valvula de escape: roda o MESMO modelo deixando as regras que
        // podem ceder cederem, e caro (ver Gerador.lpFrouxo). Uma escala
        // com um aviso honesto de quem passou do limite vale mais que um
        // bloco vazio - e e o que o encarregado faz na mao quando aperta.
        //
        // Solta PRIMEIRO so a familia que travou. Cada regra solta junta
        // centenas de variaveis novas no modelo, e modelo maior em 30
        // segundos devolve resultado pior - foi assim que uma cobertura
        // obvia (a Jessica no lugar da chefe) ficou de fora e virou
        // diaria. Soltar tudo e o ultimo recurso.
        if (/infeasible/i.test(sol.Status || '')) {
          const antes = linha.erro;
          linha.erro = (antes || '') + ' Tentando de novo, cedendo o minimo...';
          pintarAndamento();
          const peso = Gerador.CEDE[achado && achado.familia];
          let fr = Gerador.lpFrouxo(modelo, peso ? { [achado.familia]: peso } : null,
                                    null, true);
          let s2 = await Gerador.resolver(fr.lp, segundos);
          if (!GERANDO || GERANDO.parando) return;
          linha.ms = (linha.ms || 0) + (s2.ms || 0);
          let deu = /optimal|feasible|time limit/i.test(s2.Status || '')
                 && Object.keys(s2.Columns).length;
          if (!deu && peso) {                      // uma so nao bastou: solta todas
            fr = Gerador.lpFrouxo(modelo, null, null, true);
            s2 = await Gerador.resolver(fr.lp, segundos);
            if (!GERANDO || GERANDO.parando) return;
            linha.ms = (linha.ms || 0) + (s2.ms || 0);
            deu = /optimal|feasible|time limit/i.test(s2.Status || '')
               && Object.keys(s2.Columns).length;
          }
          if (deu) {
            const cedeu = Gerador.quemCedeu(fr, s2, modelo);
            // Segunda rodada: agora que se sabe QUAIS linhas tiveram de
            // quebrar, roda o modelo original sem elas. Mesmo tamanho de
            // antes, sem as variaveis de folga - e o resolvedor usa os
            // segundos para melhorar a escala, nao para carregar peso
            // morto. Se nao der, fica com o resultado da rodada frouxa.
            const quebradas = Gerador.linhasQuebradas(fr, s2);
            if (quebradas.size) {
              linha.erro = (antes || '') + ' Cedeu; agora melhorando...';
              pintarAndamento();
              // Se esta rodada falhar por qualquer motivo, fica valendo o
              // resultado da rodada frouxa: ela e so para melhorar, nunca
              // para derrubar um bloco que ja tinha solucao.
              // A linha que quebrou NAO some: ela afrouxa so o tanto que
              // precisou na rodada frouxa. Sumindo, o dia ficava sem teto
              // nenhum e o gerador empilhava gente nele - foi assim que
              // 23/12 saiu com 6 garcons num dia de 4 (16/12/2026).
              // Linha de igualdade continua saindo inteira.
              const folgaDe = {};
              (fr.folgas || []).forEach(f => {
                const v = Math.round(((s2.Columns || {})[f.nome] || {}).Primal || 0);
                if (v > 0) folgaDe[f.linha] = v;
              });
              const m3 = Object.assign({}, modelo, { estrut: modelo.estrut.map((r, i) => {
                const v = folgaDe[i];
                if (!v || r.sinal === '=') return r;
                return Object.assign({}, r, { rhs: Number(r.rhs) + (r.sinal === '<=' ? v : -v) });
              }) });
              try {
                const s3 = await Gerador.resolver(
                  Gerador.lpFrouxo(m3, {}, (r, i) => quebradas.has(i) && r.sinal === '=').lp, segundos);
                if (!GERANDO || GERANDO.parando) return;
                linha.ms = (linha.ms || 0) + (s3.ms || 0);
                if (/optimal|feasible|time limit/i.test(s3.Status || '')
                    && Object.keys(s3.Columns).length) s2 = s3;
              } catch (e) { /* fica com s2 */ }
            }
            const r2 = Gerador.lerSolucao(s2, modelo);
            Object.assign(GERANDO.dias, r2.dias);
            linha.estado = 'pronto, cedendo em regra';
            linha.diarias = r2.faltas.reduce((a, x) => a + x.faltam, 0);
            linha.erro = null;
            linha.aviso = explicaCedeu(cedeu);
          } else {
            linha.erro = antes;
          }
        }
      } else {
        const r = Gerador.lerSolucao(sol, modelo);
        Object.assign(GERANDO.dias, r.dias);
        linha.estado = /optimal/i.test(sol.Status) ? 'pronto' : 'pronto (no limite do tempo)';
        linha.diarias = r.faltas.reduce((a, x) => a + x.faltam, 0);
      }
    } catch (e) {
      linha.estado = 'falhou';
      linha.erro = e.message;
    }
    pintarAndamento();
  }

  Gerador.fecharWorker();
  if (!GERANDO || GERANDO.parando) return;

  // Folga compensatoria de feriado: encaixa nos dias que o gerador
  // acabou de montar, trocando um dia de trabalho por FC onde nao cria
  // erro (escala-compensa.js). Mesma conta do botao do painel.
  let fcGerador = null;
  if (typeof encaixarNoGerador === 'function') {
    const aviso = document.createElement('div');
    aviso.className = 'sub'; aviso.style.marginTop = '8px';
    alvo.appendChild(aviso);
    try {
      fcGerador = await encaixarNoGerador(t => { aviso.textContent = 'Folgas compensatorias: ' + t; });
    } catch (e) { fcGerador = null; }
    aviso.remove();
    if (!GERANDO || GERANDO.parando) return;
  }

  // Ajuste fino (escala-polimento.js): trocas de horario no MESMO dia
  // entre colegas do mesmo cargo que tiram avisos de 11h e de 35h sem
  // criar nada novo. So mexe no que o gerador acabou de decidir. O
  // resolvedor nao chega nessas trocas quando para no limite do tempo
  // (o Salao) - em jan/2027 elas tiraram 5 avisos a mao (23/12/2026).
  let polido = null;
  if (typeof polirAvisos === 'function') {
    const aviso = document.createElement('div');
    aviso.className = 'sub'; aviso.style.marginTop = '8px';
    alvo.appendChild(aviso);
    try {
      polido = await polirAvisos(Object.assign({}, GRADE, GERANDO.dias),
        k => GERANDO.dias[k] !== undefined && GERANDO.dias[k] !== 'FC',
        { segundos: 60, andamento: t => { aviso.textContent = 'Ajuste fino dos descansos: ' + t; } });
      polido.trocas.forEach(t => {
        GERANDO.dias[t.ka] = polido.dias[t.ka];
        GERANDO.dias[t.kb] = polido.dias[t.kb];
      });
    } catch (e) { polido = null; }
    aviso.remove();
    if (!GERANDO || GERANDO.parando) return;
  }

  // valida o resultado com o validador de verdade, antes de gravar
  const previa = Object.assign({}, GRADE, GERANDO.dias);
  const diag = Regras.validar({
    pessoas: ctx.pessoas, turnos: ctx.turnos, cargos: ctx.cargos,
    cobertura: ctx.cobertura, feriados: ctx.feriados,
    especiais: ctx.especiais,
    dispensas: ctx.dispensas,
    // os setores vao junto: e neles que mora o comeco do rodizio da
    // 12x36. Sem eles o validador acha que o Salao nao reveza e cobra
    // de todo mundo a semana da 5x2.
    setores: ctx.setores,
    ...ctxDeFora(previa, ctx.coberturas),
    prefixo: PREFIXO,
    inicio: ctx.inicio, fim: ctx.fim,
  });
  if (typeof juntarCompensa === 'function') juntarCompensa(diag, previa);
  const erros = diag.problemas.filter(p => p.nivel === 'erro');
  const totDiarias = diag.diarias.reduce((a, x) => a + x.faltam, 0);
  const n = Object.keys(GERANDO.dias).length;
  const nCorr = diasContraOCadastro().length;

  alvo.innerHTML += `
    <div class="vazio ${erros.length ? 'aviso' : ''}" style="text-align:left;margin-top:10px">
      <strong>${n} quadradinho(s) montado(s).</strong><br>
      ${!n ? `Os setores que voce marcou ja estao preenchidos de ponta a ponta.
        Para refazer, volte e troque <em>Manter como esta</em> por <em>Refazer</em>.<br>` : ''}
      ${nCorr ? `Vou acertar <strong>${nCorr} quadradinho(s)</strong> que ainda tinham turno
        ou folga em dia de ferias, afastamento, fim de contrato ou depois do ultimo dia
        do aviso previo. So grava o que a tela ja mostra; ninguem mais muda.<br>` : ''}
      Conferi com o validador: <strong>${erros.length} erro(s)</strong>,
      ${diag.problemas.length - erros.length} aviso(s) e
      <strong>${totDiarias} diaria(s)</strong> no periodo.
      ${fcGerador && fcGerador.feitos.length ? `<br>Encaixei <strong>${fcGerador.feitos.length}
        folga(s) compensatoria(s) (FC)</strong> de quem trabalhou no feriado.` : ''}
      ${polido && polido.trocas.length ? `<br>Ajuste fino: <strong>${polido.trocas.length} troca(s)
        de horario</strong> no mesmo dia entre colegas do mesmo cargo tiraram
        ${polido.antes - polido.depois} aviso(s) de descanso. Ninguem ganhou nem perdeu folga.` : ''}
      ${GERANDO.travadas.length ? `<br><br><strong>Em dias que o gerador nao mexeu</strong>
        &mdash; ja decididos pela semana anterior, por ferias ou por marcacao a mao &mdash;
        estas regras ja chegaram estouradas. <strong>Nao e resultado desta geracao</strong>;
        esta aqui so para voce saber quais sao.<br>
        ${listarTravadas(GERANDO.travadas)}` : ''}
      ${erros.length ? `<br><br>${erros.slice(0, 6).map(p =>
        `&bull; ${esc(p.pessoa || '')}: ${esc(p.texto)}`).join('<br>')}
        ${erros.length > 6 ? `<br>&bull; e mais ${erros.length - 6}.` : ''}` : ''}
    </div>`;

  btn.textContent = n || nCorr ? 'Aplicar na grade' : 'Nada para aplicar';
  btn.disabled = !(n || nCorr);
  btn.setAttribute('onclick', 'gravarGerado()');
}

// quando o solver diz que nao existe escala possivel, tenta explicar
// Procura uma restricao que seja impossivel SOZINHA, comparando o menor
// e o maior valor que o lado esquerdo pode alcancar com o limite dela.
// Nao chuta: ou acha a linha, ou devolve null.
function linhaImpossivel(modelo) {
  const topo = modelo.topo || {};
  const lim = {};
  (topo.bin || []).forEach(n => { lim[n] = 1; });
  (topo.ger || []).forEach(n => { lim[n] = 99; });
  (topo.cont || []).forEach(n => { lim[n] = 99; });
  const E = 1e-9;
  for (const r of (modelo.estrut || [])) {
    let min = 0, max = 0;
    (r.termos || []).forEach(([c, n]) => {
      const u = lim[n] === undefined ? 99 : lim[n];
      if (c > 0) max += c * u; else min += c * u;
    });
    const ruim = r.sinal === '<=' ? min > r.rhs + E
               : r.sinal === '>=' ? max < r.rhs - E
               : (r.rhs < min - E || r.rhs > max + E);
    if (ruim) return r;
  }
  return null;
}

// Traduz a marca da restricao. A marca termina em '#indice da pessoa'
// quando a regra e de uma pessoa so.
function explicaMarca(marca, modelo) {
  const corte = String(marca || '').split('#');
  const tag = corte[0];
  const a = corte.length > 1 ? (modelo.ativos || [])[Number(corte[1])] : null;
  const quem = a && a.p ? a.p.nome : null;
  const q = quem ? quem : 'alguem';
  const mapa = {
    'semana': `a semana de ${q} nao fecha: os dias ja travados na grade nao`
            + ' deixam ela cumprir os dias de trabalho da escala dela',
    'folga-colada': `nao sobra nenhum par de dias juntos para a folga de ${q}`,
    'feriado-par': `o combinado de Natal x Ano Novo nao cabe para ${q}: o que ja esta`
            + ' gravado na grade poe ela trabalhando (ou folgando) nos dois pares',
    'turma-fechada': `a turma de ${q} tem de trabalhar e folgar junto, e isso nao cabe`
            + ' nos dias que ja estao gravados na grade',
    'folga-permitida': `${q} so pode folgar nos dias marcados em "Pode folgar em",`
            + ' e nesses dias ela esta travada na grade',
    'domingo': `${q} nao consegue folgar nenhum domingo do mes`,
    'domingo-teto': `${q} teria de folgar mais de 1 domingo em 4 semanas`,
    'cobertura-manual': `a cobertura lancada em "Quem cobre quem" para ${q} nao cabe:`
            + ' o turno pedido nao e aceito pelo posto, ou o dia esta travado',
    'cobre-folga': `${q} nao tem como cobrir a folga de quem esta no "Quem cobre quem"`
            + ' nesse dia: o que ja esta gravado na grade trava os dois',
    'z-so-na-folga': 'a conta de quem cobre um posto ficou impossivel',
    'turno-fixo': `o turno fixo de ${q} nao e aceito por nenhum posto do cargo dela`,
  };
  return mapa[tag] || ('a regra "' + marca + '" nao tem solucao');
}


// Traduz o resultado de Gerador.porQueNaoFecha para portugues de gente.
// Cada entrada e [o que e, por que nao cabe].
const FAMILIA_TRAVA = {
  'semana': ['a conta de dias da semana',
    'nao cabem os dias de trabalho e de folga da escala dessas pessoas nos dias que sobraram'],
  'semana-parcial': ['a semana cortada pela janela',
    'a primeira ou a ultima semana da escala tem poucos dias e nao cabe o ritmo dessas pessoas'],
  'folga-colada': ['a preferencia de folgas coladas',
    'nao sobra nenhum par de dias juntos para a folga dessas pessoas'],
  'feriado-par': ['o combinado de Natal x Ano Novo',
    'quem trabalha em 24 e 25 folga em 31 e 01, e o que ja esta gravado na grade diz o contrario'],
  'folga-permitida': ['o campo "Pode folgar em"',
    'a folga so pode cair nos dias marcados no cadastro, e esses dias nao estao livres'],
  'domingo': ['o domingo de folga',
    'essas pessoas ficariam sem nenhum domingo de folga no ciclo de 4 semanas'],
  'domingo-teto': ['o rodizio de domingos (trabalha 3, folga 1)',
    'essas pessoas folgam um domingo antes da hora, como excecao'],
  'domingo-justo': ['a divisao dos domingos',
    'nao da para repartir os domingos de folga entre quem precisa'],
  'cobertura-manual': ['uma cobertura do "Quem cobre quem"',
    'o turno pedido nao e aceito pelo posto coberto, ou o dia ja esta travado na grade'],
  'z-so-na-folga': ['o "so na folga" de quem cobre',
    'quem pode cobrir o posto so poderia fazer isso na propria folga, e folga nao sobra'],
  'turno-fixo': ['o turno fixo',
    'o turno fixo dessas pessoas nao e aceito por nenhum posto do cargo delas'],
  'fim-de-semana': ['o sabado e o domingo alternados de garcom e cumim',
    'nao deu para quem folgou num sabado (ou domingo) trabalhar no seguinte'],
  'seguidos': ['o limite de dias seguidos de trabalho',
    'essas pessoas teriam que emendar mais dias do que a regra deixa'],
  '12x36': ['o rodizio da 12x36',
    'o dia que o rodizio manda trabalhar (ou folgar) bate de frente com algo ja gravado na grade'],
  'turma-fechada': ['a turma fechada do setor',
    'o grupo de dias tem de trabalhar e folgar junto, e isso nao cabe nos dias que sobraram'],
  'cobre-folga': ['a cobertura "nas folgas" do Quem cobre quem',
    'quem cobre nao tem como trabalhar em todas as folgas de quem e coberto (limite de dias, descanso ou ferias)'],
  'cobertura-nomeada': ['a cobertura de quem voce nomeou',
    'quem o cadastro nomeou para cobrir esse posto nao esta disponivel no dia em que o dono sai'],
  'cobertura': ['a exigencia minima de um posto',
    'o posto pede mais gente do que existe e nao da nem para abrir diaria'],
};

function explicaFamilia(achado, modelo) {
  const nomes = (achado.idx || [])
    .map(i => ((modelo.ativos || [])[i] || {}).p).filter(Boolean)
    .map(p => nomeExibido(p.nome));
  const quem = !nomes.length ? ''
    : nomes.length > 3 ? nomes.slice(0, 3).join(', ') + ' e mais ' + (nomes.length - 3)
    : nomes.join(', ');
  const f = FAMILIA_TRAVA[achado.familia]
    || ['a regra "' + achado.familia + '"', 'nao tem solucao junto com o resto'];
  return `nao fecha: ${f[0]} - ${f[1]}.`
    + (quem ? ` Quem aperta: ${quem}.` : '')
    + ' Afrouxando so isso a escala fecha; o resto das regras esta ok.';
}

// O bloco so fechou porque alguma regra cedeu: diz qual, quantas vezes
// e com quem. Isso NAO e um erro do cadastro - e a conta nao fechando, e
// o gerador escolhendo o menor estrago em vez de devolver nada.
// Regras que ja chegaram estouradas em dias decididos de antemao.
// Agrupa por regra e diz de quem. So informa - a decisao de esticar
// alguem, ou de travar uma semana a mao, e de quem monta a escala.
function listarTravadas(lista) {
  const por = {};
  lista.forEach(t => {
    (por[t.familia] = por[t.familia] || []).push(t.pessoa);
  });
  return Object.keys(por).map(fam => {
    const f = FAMILIA_TRAVA[fam] || ['a regra "' + fam + '"'];
    const quem = por[fam].filter(Boolean).map(n => esc(nomeExibido(n)));
    return '&bull; ' + esc(f[0]) + (quem.length ? ': ' + quem.join(', ') : '');
  }).join('<br>');
}

function explicaCedeu(fora) {
  const partes = Object.keys(fora).map(fam => {
    const f = FAMILIA_TRAVA[fam] || ['a regra "' + fam + '"'];
    const e = fora[fam];
    const quem = Object.keys(e.pessoas).sort((a, b) => e.pessoas[b] - e.pessoas[a]);
    return f[0] + ' (' + e.vezes + 'x'
      + (quem.length ? ': ' + quem.slice(0, 3).join(', ')
          + (quem.length > 3 ? ' e mais ' + (quem.length - 3) : '') : '') + ')';
  });
  if (!partes.length) return 'fechou sem precisar ceder em nada.';
  return 'Fechou cedendo em: ' + partes.join('; ')
       + '. Confira essas pessoas na grade antes de aplicar.';
}

function motivoSemSolucao(status, modelo) {
  if (!/infeasible/i.test(status || '')) {
    return 'o resolvedor parou: ' + (status || 'sem resposta');
  }
  const r = linhaImpossivel(modelo);
  if (r) return 'nao fecha: ' + explicaMarca(r.marca, modelo);

  // Nenhuma regra e impossivel sozinha. Quem chama isto ja tentou achar
  // a familia culpada com Gerador.porQueNaoFecha; se chegou aqui, nem
  // tirar uma familia inteira resolveu. Entao NAO inventamos culpado:
  // citamos so os campos que alguem deste bloco realmente preencheu.
  const campo = (f, teste) => {
    const q = (modelo.ativos || []).filter(a => a.p && teste(a.p)).map(a => nomeExibido(a.p.nome));
    return q.length ? `${f} (${q.slice(0, 3).join(', ')}${q.length > 3 ? ' e mais ' + (q.length - 3) : ''})` : null;
  };
  const pistas = [
    campo('turno fixo', p => p.turno_fixo),
    campo('dias de folga limitados', p => (p.dias_folga_permitidos || []).length),
    campo('lista de turnos', p => (p.turnos_permitidos || []).length),
    campo('hora limite', p => p.hora_limite),
  ].filter(Boolean);
  return 'nao fecha, e nao consegui apontar uma regra unica: e a combinacao delas.'
       + (pistas.length
            ? ' Neste bloco os campos que apertam o cadastro sao ' + pistas.join('; ') + '.'
            : ' Neste bloco ninguem tem turno fixo, dias de folga limitados nem hora limite,'
              + ' entao o aperto vem das exigencias de cobertura e do tamanho da equipe.')
       + ' Veja tambem as coberturas lancadas em "Quem cobre quem".';
}

// Quadradinhos gravados que contradizem o cadastro (ferias, afastamento,
// fim do contrato, aviso previo que ja passou do ultimo dia), nos setores
// marcados. Separado do gravarGerado (28/12/2026): a previa conta estes
// dias tambem. Antes, com "Manter como esta" e nada novo para montar, o
// botao ficava em "Nada para aplicar" e a correcao nunca rodava - o
// Diego seguia com turnos depois do ultimo dia do aviso previo.
function diasContraOCadastro() {
  if (!GERANDO) return [];
  const out = [];
  const marcados = GERANDO.marcados;
  const cargosU = cargosDaUnidade();
  const setorDe = (p) => {
    const c = cargosU.find(g => g.id === p.cargo_id);
    return c ? c.setor_id : null;
  };
  const datas = Regras.listaDeDatas(inicioDaEscala(), ultimoDia());
  (equipeDaJanela() || []).forEach(p => {
    if (marcados && !marcados.has(setorDe(p))) return;
    datas.forEach(iso => {
      const cod = Regras.afastadoEm(p, iso);
      if (!cod) return;
      const k = p.id + '|' + iso;
      // so corrige quadradinho que EXISTE e diz outra coisa. Quem esta
      // de ferias o periodo todo nunca teve linha nenhuma, e continua
      // sem: a tela ja mostra FE por conta do cadastro.
      if (GRADE[k] === undefined || GRADE[k] === cod) return;
      if (GERANDO.dias[k] !== undefined) return;
      out.push({ k, pid: p.id, iso, cod });
    });
  });
  return out;
}

async function gravarGerado() {
  if (!GERANDO || !gradeVersao) return;
  if (!(await garantirSessao())) return;
  const btn = document.getElementById('g-ok');
  btn.disabled = true; btn.textContent = 'Guardando copia...';

  // antes de reescrever em massa, guarda como esta agora
  if (!(await guardarCopia('antes de gerar'))) {
    btn.disabled = false; btn.textContent = 'Aplicar na grade'; return;
  }
  btn.textContent = 'Gravando...';

  const agora = new Date().toISOString();
  const linhas = Object.keys(GERANDO.dias).map(k => ({
    versao_id: gradeVersao.id,
    funcionario_id: k.slice(0, k.lastIndexOf('|')),
    data: k.slice(k.lastIndexOf('|') + 1),
    codigo: GERANDO.dias[k],
    origem: 'gerador',
    atualizado_em: agora,
  }));

  // Quadradinho que contradiz ferias ou afastamento tambem entra aqui.
  // O gerador nunca o reescreve sozinho: dia de ferias chega decidido,
  // nao vira variavel, entao nao sai na resposta dele. Resultado: a
  // tela ja mostrava FE e travava a edicao, mas o banco continuava
  // dizendo que a pessoa trabalha - e o aviso mandava gerar de novo,
  // o que nao resolvia nunca.
  //
  // Vale no periodo inteiro, nao so a partir da data escolhida: aqui
  // nao se decide nada, so se grava o que o cadastro ja diz e a tela
  // ja mostra. E so nos setores marcados, para quem ficou de fora
  // continuar intocado.
  const corrigidos = [];
  diasContraOCadastro().forEach(({ k, pid, iso, cod }) => {
    linhas.push({
      versao_id: gradeVersao.id, funcionario_id: pid, data: iso,
      codigo: cod, origem: 'gerador', atualizado_em: agora,
    });
    corrigidos.push(k);
  });
  // o que o gerador reescreveu deixa de ser marcacao do usuario
  Object.keys(GERANDO.dias).forEach(k => MANUAIS.delete(k));
  corrigidos.forEach(k => MANUAIS.delete(k));

  // para o historico: quantos dias de fato mudaram
  const mudaram = linhas.filter(l => GRADE[l.funcionario_id + '|' + l.data] !== l.codigo).length;
  const nomesSetores = (SETORES || []).filter(x => GERANDO.marcados && GERANDO.marcados.has(x.id))
    .map(x => x.nome);

  // em lotes, para nao estourar o limite da requisicao
  const comNome = comQuem(linhas);
  for (let i = 0; i < comNome.length; i += 400) {
    const { error } = await sb.from('escala_dias')
      .upsert(comNome.slice(i, i + 400), { onConflict: 'versao_id,funcionario_id,data' });
    if (error) {
      toast('Nao gravou: ' + error.message, 'erro');
      btn.disabled = false; btn.textContent = 'Aplicar na grade';
      return;
    }
  }

  registrar('Escala gerada e aplicada', `${nomesSetores.join(', ') || 'setores'}`
    + (GERANDO.de ? ` a partir de ${dataBR(GERANDO.de)}` : '')
    + (GERANDO.manuais === 'refazer' ? ', refazendo o que ja estava preenchido' : ', mantendo o que ja estava preenchido')
    + ` - ${mudaram} dia(s) mudaram`);

  const n = linhas.length;
  GERANDO = null;
  fecharModal();
  toast(`${n} quadradinho(s) gravado(s).`, 'ok');
  recarregarGrade();
}
