// ════════════════════════════════════════════════════════════════
// ESCALA DE TRABALHO — Tambaqui de Banda
//
// Tela separada do financeiro, no padrao das telas do estoque
// (producao.html / contagem.html): login proprio, Supabase direto do
// navegador, nada de framework.
//
// ETAPA 1: cadastro. Equipe, cargos, setores, turnos, cobertura e feriados.
// A grade da escala e o gerador vem nas etapas seguintes.
//
// Tabelas (todas criadas pelos SQL_ESCALA_ETAPA0 e ETAPA1):
//   rh_funcionarios, escala_cargos, escala_turnos, escala_cobertura,
//   escala_feriados, escala_versoes, escala_dias, escala_diarias, escala_log,
//   escala_diarista_cargos
// Nao le nem escreve NENHUMA tabela do financeiro ou do estoque, fora
// "unidades" e "perfis", so leitura.
// ════════════════════════════════════════════════════════════════

// ehDono: administrador do sistema (perfis.is_admin). ehAdmin: pode
// editar a escala DESTA unidade - o dono, ou quem ele marcou na tela
// Configuracoes (escala_config.editores). O nome ficou ehAdmin porque o
// programa inteiro ja pergunta por ele antes de deixar mexer.
let sb, user, ehAdmin = false, ehDono = false;
let PERFIS = [];
let MEU_NOME = '';                        // quem esta logado, para o historico
const SEM_FIM = '2099-12-31';             // cobertura "sem data para acabar"                          // logins, so para o dono escolher editores

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sab'];
const UNIDADES_ESCALA = [
  'e031eced-0652-4af0-ad2a-13b65a29f814',  // Tambaqui de Banda Teatro (Centro)
  '6696a0dc-71f9-4a98-bdb4-42d9dd989cb1',  // Delivery P10
];
const APELIDO_UNIDADE = {
  'e031eced-0652-4af0-ad2a-13b65a29f814': 'Centro',
  '6696a0dc-71f9-4a98-bdb4-42d9dd989cb1': 'Parque 10',
};

// Menu: a Escala direto, em cima; o resto num grupo so, Cadastro, que
// fica fechado ate a pessoa clicar nele ou abrir uma tela de dentro.
// Os ids das abas nao mudam: o navegador guarda a ultima aberta por eles.
const MENUS = [
  { id: 'escala', rotulo: 'Escala', icone: 'fa-calendar-days', abas: [
      { id: 'grade', rotulo: 'Escala', icone: 'fa-calendar-days' },
  ]},
  { id: 'cadastro', rotulo: 'Cadastro', icone: 'fa-folder-open', abas: [
      { id: 'equipe',    rotulo: 'Equipe',          icone: 'fa-users' },
      { id: 'quemcobre', rotulo: 'Quem cobre quem', icone: 'fa-people-arrows' },
      { id: 'setores',   rotulo: 'Setores',         icone: 'fa-layer-group' },
      { id: 'cargos',    rotulo: 'Cargos',          icone: 'fa-id-badge' },
      { id: 'turnos',    rotulo: 'Turnos',          icone: 'fa-clock' },
      { id: 'cobertura', rotulo: 'Gente por dia',   icone: 'fa-user-check' },
      { id: 'feriados',  rotulo: 'Feriados e dias especiais', icone: 'fa-umbrella-beach' },
      { id: 'config',    rotulo: 'Configuracoes',   icone: 'fa-gear' },
  ]},
];
// grupos fechados na barra lateral (o do assunto aberto nunca fecha sozinho)
let gruposFechados = new Set();

// A tela principal e a Grade. Recarregando, volta para a tela em que a
// pessoa estava (guardada neste navegador); tela que nao existe mais cai
// na Grade.
let abaAtual = (() => {
  let salva = null;
  try { salva = localStorage.getItem('escala-aba'); } catch (e) { /* navegador travado */ }
  return MENUS.some(g => g.abas.some(a => a.id === salva)) ? salva : 'grade';
})();
let menuAtual = (MENUS.find(g => g.abas.some(a => a.id === abaAtual)) || MENUS[0]).id;
// comeca so com o grupo da tela aberta a mostra
gruposFechados = new Set(MENUS.filter(g => g.id !== menuAtual).map(g => g.id));
function lembrarAba() {
  try { localStorage.setItem('escala-aba', abaAtual); } catch (e) { /* navegador travado */ }
}
let unidadeAtual = UNIDADES_ESCALA[0];
let UNIDADES = [], SETORES = [], CARGOS = [], TURNOS = [], COBERTURA = [], FERIADOS = [], EQUIPE = [];
let ESPECIAIS = [];                       // dias em que a casa abre so um periodo
let CONFIG_ESCALA = [];                   // escala_config, uma linha por unidade
let QUEM_COBRE = [];                      // escala_coberturas (nao confundir com COBERTURA,
                                          // que e a cobertura MINIMA por cargo e dia)
let filtro = { texto: '', cargo: '', setor: '', status: 'ativos' };

// ── util ────────────────────────────────────────────────────────
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg, tipo) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = tipo || '';
  t.style.display = 'block';
  clearTimeout(t._tm);
  t._tm = setTimeout(() => { t.style.display = 'none'; }, tipo === 'erro' ? 6000 : 3200);
}

function dataBR(iso) {
  if (!iso) return '';
  const [a, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}
function hhmm(t) { return t ? String(t).slice(0, 5) : ''; }

// ── quem mudou ──────────────────────────────────────────────────
// Cada acao que grava na escala ou no cadastro deixa uma linha em
// escala_historico: quem, quando e o que. E cada dia da escala guarda
// quem o gravou por ultimo (escala_dias.alterado_por). O historico
// nunca trava o trabalho: se a tabela ainda nao existe ou a gravacao
// falha, a acao segue e so o registro fica faltando.
let TEM_HISTORICO = true;
let TEM_QUEM = false;                     // escala_dias.alterado_por: a grade confirma ao ler
function quemSou() { return MEU_NOME || (user && user.email) || null; }

async function registrar(acao, detalhe, opc) {
  if (!TEM_HISTORICO || !sb || !user) return;
  const o = opc || {};
  const versao = o.versao !== undefined ? o.versao
    : ((typeof gradeVersao !== 'undefined' && gradeVersao) ? gradeVersao.id : null);
  try {
    const { error } = await sb.from('escala_historico').insert({
      unidade_id: o.unidade || unidadeAtual, versao_id: versao,
      usuario_id: user.id, usuario: quemSou(),
      acao: acao, detalhe: detalhe ? String(detalhe).slice(0, 4000) : null,
    });
    if (error) throw error;
  } catch (e) {
    if (/escala_historico/i.test(e.message || '')) TEM_HISTORICO = false;
    console.warn('historico nao gravou:', e.message || e);
  }
}

// Poe o nome de quem esta gravando nas linhas de escala_dias.
function comQuem(linhas) {
  if (!TEM_QUEM) return linhas;
  const q = quemSou();
  const um = l => Object.assign({}, l, { alterado_por: q });
  return Array.isArray(linhas) ? linhas.map(um) : um(linhas);
}

// O nome de um id do cadastro (cargo, setor, turno, pessoa, unidade).
function nomeDoId(v) {
  const p = (EQUIPE || []).find(i => i.id === v);
  if (p) return nomeExibido(p.nome);
  const x = [CARGOS, SETORES, TURNOS, UNIDADES]
    .map(l => (l || []).find(i => i.id === v)).find(Boolean);
  return x ? (x.nome || x.codigo || v) : v;
}

const ROTULO_CAMPO = {
  nome: 'nome', nome_completo: 'nome completo', funcao: 'funcao', cargo_id: 'cargo',
  tipo_contrato: 'contrato', status: 'situacao', data_desligamento: 'ultimo dia',
  tipo_escala: 'escala', grupo_dias: 'grupo de dias', turno_padrao: 'turno de sempre',
  telefone: 'telefone', data_admissao: 'admissao', ferias_inicio: 'inicio ferias/afastamento',
  ferias_fim: 'fim ferias/afastamento', turno_fixo: 'turno fixo', hora_limite: 'hora limite',
  carrega_mesa: 'carrega mesa', turnos_permitidos: 'turnos que pode fazer',
  dias_folga_permitidos: 'dias de folga', observacao: 'observacao',
  afastamento_tipo: 'tipo de afastamento', folga_emendada: 'folga emendada',
  grupo_festa: 'grupo de fim de ano', folgas_rodizio: 'rodizio de folgas',
  cadastro_conferido: 'cadastro conferido', contrato_inicio: 'inicio do contrato',
  contrato_fim: 'fim do contrato', atestado_inicio: 'inicio do atestado',
  atestado_fim: 'fim do atestado', cargo_anterior_id: 'cargo anterior',
  cargo_anterior_ate: 'cargo anterior ate', setor_id: 'setor', minimo: 'minimo',
  turnos: 'turnos', extra_pessoas: 'quem cobre', extra_ate: 'vale ate',
  valido_de: 'a partir de', hora_inicio: 'entrada', hora_fim: 'saida',
  data_inicio: 'de', data_fim: 'ate', turno: 'turno', turno_codigo: 'turno',
};

// Historico de uma linha do cadastro salva: criada, ou o que mudou nela.
function registrarCadastro(oque, antes, depois, extra, titulo) {
  const m = antes ? oQueMudou(antes, depois) : '';
  const partes = [m, extra].filter(Boolean).join('; ');
  if (antes && !partes) return;                        // salvou sem mudar nada
  const t = titulo || ((depois.codigo ? depois.codigo + ' ' : '') + (depois.nome || ''));
  registrar(oque + (antes ? ' alterado' : ' criado'), t + (partes ? ': ' + partes : ''), { versao: null });
}

// "campo: antes -> depois" do que mudou entre duas versoes de uma linha.
function oQueMudou(antes, depois) {
  if (!antes || !depois) return '';
  const fora = new Set(['id', 'criado_em', 'atualizado_em', 'criado_por']);
  const fmt = (k, v) => {
    if (v === null || v === undefined || v === '') return '(vazio)';
    if (Array.isArray(v)) return v.length ? v.map(x => fmt(k, x)).join(', ') : '(vazio)';
    if (typeof v === 'boolean') return v ? 'sim' : 'nao';
    if (typeof v === 'object') return JSON.stringify(v);
    const t = String(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return dataBR(t);
    if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(t)) return String(nomeDoId(t));
    if (k === 'dias_folga_permitidos' && /^\d$/.test(t)) return DIAS[Number(t)];
    return t;
  };
  return Object.keys(depois)
    .filter(k => !fora.has(k) && fmt(k, antes[k]) !== fmt(k, depois[k]))
    .map(k => `${ROTULO_CAMPO[k] || k.replace(/_/g, ' ')}: ${fmt(k, antes[k])} -> ${fmt(k, depois[k])}`)
    .join('; ');
}

function cargoDe(id) { return CARGOS.find(s => s.id === id); }
// A escala de trabalho e do cargo; a da ficha so vale se o cargo nao
// disser nada. Todas as telas mostram esta, para nao exibir "4x3" para
// quem na verdade esta na 12x36 do cargo dela.
function escalaDe(f) { return Regras.tipoEscalaDe(f, cargoDe(f && f.cargo_id)); }

// Como a escala da pessoa aparece nas listas: a escala e o GRUPO DE DIAS
// (Almoco, Jantar), que e o que diz em quais dias ela trabalha e folga.
// A hora de entrada nao entra aqui: ela esta no quadradinho do turno,
// na coluna ao lado.
function rotuloEscala(f) {
  const tipo = Regras.nomeEscala(escalaDe(f));
  const g = String((f && f.grupo_dias) || '').trim();
  return g ? tipo + ' ' + g : tipo;
}

// os grupos de dias ja usados nesta unidade, para sugerir na ficha
function gruposUsados() {
  const vistos = new Set();
  (EQUIPE || []).forEach(p => {
    if (p.unidade_id === unidadeAtual && p.grupo_dias) vistos.add(p.grupo_dias);
  });
  return [...vistos].sort();
}
// O mesmo codigo (M, N, F) existe em cada unidade, com horario proprio:
// vale o da unidade aberta na tela; sem ele, o primeiro que houver.
function turnoDe(cod, uni) {
  const u = uni || unidadeAtual;
  return TURNOS.find(t => t.codigo === cod && t.unidade_id === u)
    || TURNOS.find(t => t.codigo === cod);
}

// Le uma tabela inteira, em paginas de 1000 (o PostgREST corta em 1000).
async function sel(tabela, cols, montar) {
  let out = [], de = 0;
  for (;;) {
    let q = sb.from(tabela).select(cols).range(de, de + 999);
    if (montar) q = montar(q);
    const { data, error } = await q;
    if (error) throw new Error(`${tabela}: ${error.message}`);
    out = out.concat(data || []);
    if (!data || data.length < 1000) return out;
    de += 1000;
  }
}

// ── sessao ──────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  sb = window.supabase.createClient(SB_URL, SB_KEY);
  const { data: { session } } = await sb.auth.getSession();
  if (session) { user = session.user; entrar(); }
});

async function fazerLogin() {
  const email = document.getElementById('login-email').value.trim();
  const senha = document.getElementById('login-senha').value;
  const erro = document.getElementById('login-erro');
  const btn = document.getElementById('btn-login');
  if (!email || !senha) { erro.textContent = 'Preencha e-mail e senha.'; return; }
  btn.disabled = true; btn.textContent = 'Entrando...'; erro.textContent = '';
  const { data, error } = await sb.auth.signInWithPassword({ email, password: senha });
  btn.disabled = false; btn.textContent = 'Entrar';
  if (error) {
    erro.textContent = /fetch|network/i.test(error.message)
      ? 'Sem internet. Tente de novo.' : 'E-mail ou senha incorretos.';
    return;
  }
  user = data.user;
  entrar();
}

async function sair() {
  await sb.auth.signOut();
  location.reload();
}

async function garantirSessao() {
  try { const { data } = await sb.auth.getSession(); if (data?.session) return true; } catch (e) { console.warn(e); }
  toast('Seu acesso expirou. Entre de novo.', 'erro');
  document.getElementById('tela-app').style.display = 'none';
  document.getElementById('tela-login').style.display = 'flex';
  return false;
}

async function entrar() {
  // Permissao: o login precisa ter "escala" na lista de sistemas. Quem nao tem
  // lista nenhuma e cadastro antigo e entra em tudo, como ja acontece nos
  // outros dois sistemas.
  const sistemas = user.user_metadata?.sistemas;
  if (sistemas && !sistemas.includes('escala')) {
    document.getElementById('login-erro').textContent =
      'Este login nao tem acesso a Escala. Peca para liberarem na tela de Usuarios.';
    await sb.auth.signOut();
    return;
  }
  document.getElementById('tela-login').style.display = 'none';
  document.getElementById('tela-app').style.display = 'block';
  await carregar();
}

// ── dados ───────────────────────────────────────────────────────
async function carregar() {
  const corpo = document.getElementById('corpo');
  corpo.innerHTML = '<div class="vazio">Carregando...</div>';
  try {
    const { data: perfil } = await sb.from('perfis').select('is_admin,nome').eq('id', user.id).maybeSingle();
    ehDono = perfil?.is_admin === true;
    MEU_NOME = (perfil && perfil.nome) || user.email || '';

    [UNIDADES, SETORES, CARGOS, TURNOS, COBERTURA, FERIADOS, EQUIPE, CONFIG_ESCALA,
     QUEM_COBRE, ESPECIAIS] = await Promise.all([
      sel('unidades', 'id,nome', q => q.in('id', UNIDADES_ESCALA)),
      sel('escala_setores', '*', q => q.order('ordem')),
      sel('escala_cargos', '*', q => q.order('ordem')),
      sel('escala_turnos', '*', q => q.order('ordem')),
      sel('escala_cobertura', '*'),
      sel('escala_feriados', '*', q => q.order('data')),
      sel('rh_funcionarios', '*', q => q.order('nome')),
      sel('escala_config', '*').catch(() => []),
      sel('escala_coberturas', '*', q => q.order('data_inicio')).catch(() => []),
      sel('escala_dias_especiais', '*', q => q.order('data')).catch(() => []),
    ]);

    PERFIS = ehDono
      ? await sel('perfis', 'id,nome,email,ativo,is_admin', q => q.order('nome')).catch(() => [])
      : [];
    atualizarPermissao();

    const selU = document.getElementById('sel-unidade');
    selU.innerHTML = UNIDADES
      .sort((a, b) => UNIDADES_ESCALA.indexOf(a.id) - UNIDADES_ESCALA.indexOf(b.id))
      .map(u => `<option value="${u.id}">${esc(APELIDO_UNIDADE[u.id] || u.nome)}</option>`).join('');
    selU.value = unidadeAtual;

    pintarAbas();
    // abrirAba, e nao pintar: se a tela guardada for a Grade, ela precisa
    // buscar a escala no banco antes de desenhar. Com pintar() direto ela
    // desenhava a janela padrao vazia ("Nao existe escala...").
    abrirAba();
  } catch (e) {
    corpo.innerHTML = `<div class="vazio">Nao consegui carregar: ${esc(e.message)}</div>`;
  }
}

// quem pode editar muda com a unidade: a Anna pode editar o Centro e nao
// o Parque 10
function atualizarPermissao() {
  const c = (CONFIG_ESCALA || []).find(x => x.unidade_id === unidadeAtual);
  ehAdmin = ehDono || (!!user && ((c && c.editores) || []).indexOf(user.id) >= 0);
}

function trocarUnidade() {
  unidadeAtual = document.getElementById('sel-unidade').value;
  atualizarPermissao();
  filtro.cargo = '';
  filtro.setor = '';
  equipeAberta = new Set();
  if (abaAtual === 'grade') { carregarGrade(); return; }   // a grade e por unidade
  gradeVersao = null;                                       // forca recarregar depois
  pintar();
}

// ── barra lateral ───────────────────────────────────────────────
// Mesmo modelo do financeiro e do estoque: grupos que abrem e fecham,
// item ativo marcado. O grupo do assunto aberto nunca aparece fechado.
function pintarAbas() {
  document.getElementById('menus').innerHTML = MENUS.map(g => {
    if (g.abas.length === 1) {
      const a = g.abas[0];
      return `<button class="sb-item sb-solto ${a.id === abaAtual ? 'ativa' : ''}"
        onclick="irPara('${a.id}')"><i class="fas ${a.icone}"></i><span>${a.rotulo}</span></button>`;
    }
    const fechado = gruposFechados.has(g.id) && g.id !== menuAtual;
    return `<div class="sb-grupo ${fechado ? 'fechado' : ''}">
      <button class="sb-grupo-topo" onclick="alternarGrupo('${g.id}')">
        <i class="fas ${g.icone}"></i><span>${g.rotulo}</span>
        <i class="fas fa-chevron-down seta"></i>
      </button>
      <div class="sb-itens">
        ${g.abas.map(a => `<button class="sb-item ${a.id === abaAtual ? 'ativa' : ''}"
          onclick="irPara('${a.id}')"><i class="fas ${a.icone}"></i><span>${a.rotulo}</span></button>`).join('')}
      </div>
    </div>`;
  }).join('');
  const em = document.getElementById('sb-email');
  if (em) em.textContent = user?.email || '';
  marcarTema();
}

function alternarGrupo(id) {
  if (gruposFechados.has(id)) gruposFechados.delete(id); else gruposFechados.add(id);
  if (id === menuAtual && gruposFechados.has(id)) {
    // fechar o grupo do assunto aberto so faz sentido saindo dele
    menuAtual = (MENUS.find(g => g.id !== id) || {}).id || menuAtual;
  }
  pintarAbas();
}

function irPara(id) {
  abaAtual = id;
  lembrarAba();
  menuAtual = (MENUS.find(g => g.abas.some(a => a.id === id)) || {}).id || menuAtual;
  // saindo do Cadastro para a Escala, o Cadastro fecha de novo
  gruposFechados = new Set(MENUS.filter(g => g.id !== menuAtual).map(g => g.id));
  alternarMenu(false);                      // no celular, fecha a gaveta
  pintarAbas(); abrirAba();
}

// ── gaveta do celular ───────────────────────────────────────────
function alternarMenu(abrir) {
  const b = document.body;
  const vai = abrir === undefined ? !b.classList.contains('menu-aberto') : !!abrir;
  b.classList.toggle('menu-aberto', vai);
}

// ── claro / escuro ──────────────────────────────────────────────
// A folha impressa nao muda: papel e papel.
function trocarTema(t) {
  document.documentElement.setAttribute('data-tema', t);
  try { localStorage.setItem('escala-tema', t); } catch (e) { /* navegador travado */ }
  marcarTema();
}

function marcarTema() {
  const t = document.documentElement.getAttribute('data-tema') || 'claro';
  const c = document.getElementById('tema-claro');
  const e = document.getElementById('tema-escuro');
  if (c) c.classList.toggle('on', t === 'claro');
  if (e) e.classList.toggle('on', t === 'escuro');
}

// A grade busca os dados dela no banco; as outras abas ja tem tudo em memoria.
function abrirAba() {
  if (abaAtual === 'grade' && !gradeVersao && !gradeCarregando) { carregarGrade(); return; }
  pintar();
}

function pintar() {
  const f = { equipe: telaEquipe, setores: telaSetores, cargos: telaCargos, turnos: telaTurnos,
              cobertura: telaCobertura, quemcobre: telaQuemCobre,
              feriados: telaFeriados, config: telaConfig,
              grade: telaGrade }[abaAtual];
  document.getElementById('corpo').innerHTML = f();
}

// A grade e o assunto da proxima etapa.
// telaGrade() vive em escala-grade.js.

// ════════════════════════════════════════════════════════════════
// EQUIPE
// ════════════════════════════════════════════════════════════════
function cargosDaUnidade() { return CARGOS.filter(s => s.unidade_id === unidadeAtual); }

function equipeDaUnidade() {
  return EQUIPE.filter(f => f.unidade_id === unidadeAtual);
}

// A pessoa como ela era nesses dias (mudanca de cargo com data,
// 21/12/2026): se o ultimo dia ainda e do cargo anterior, ela volta com
// ele - a escala de antes da mudanca fica como foi trabalhada. A ficha
// de hoje (turno de sempre, lista de turnos) e do cargo novo, por isso
// nao vai junto.
function pessoaNosDias(p, ultimo) {
  if (!p || !ultimo || !Regras.noCargoAnterior(p, ultimo)) return p;
  return Object.assign({}, p, { cargo_id: p.cargo_anterior_id,
    turno_padrao: null, turnos_permitidos: null, turno_fixo: null });
}
// A equipe da escala aberta. Escala que acaba antes da mudanca: ela no
// cargo anterior. Escala que pega a mudanca no meio: ela no cargo novo,
// e os dias de antes vao para o cargo anterior pela "cobertura de
// historico" (coberturasDoPeriodo).
function equipeDaJanela() {
  const fim = typeof ultimoDia === 'function' ? ultimoDia() : null;
  return equipeDaUnidade().map(p => pessoaNosDias(p, fim));
}

// Quem entra na escala. Fora os desligados e os diaristas, fica de fora
// tambem quem esta AFASTADO do primeiro ao ultimo dia da janela - o
// afastamento do INSS, sem data de volta, que so enchia a tela de AT.
// Atestado curto, que pega poucos dias, continua aparecendo: ali o AT
// e informacao, porque a pessoa volta dentro do periodo.
// Ferias nao entram nesta regra de proposito: ferias tem data de volta
// e o gestor precisa ver quem esta fora e ate quando.
function naEscala(f) {
  if (!f) return false;
  if (f.status === 'desligado' || f.tipo_contrato === 'diarista') return false;
  // temporario cujo contrato nao toca este periodo (acabou ou nem comecou)
  if (f.tipo_contrato === 'temporario' && Regras.foraDoPeriodoTodo(f, primeiroDia(), ultimoDia())) return false;
  // aviso previo cujo ultimo dia ficou antes deste periodo: ja saiu
  if (f.status === 'aviso' && Regras.foraDoPeriodoTodo(f, primeiroDia(), ultimoDia())) return false;
  if (f.status !== 'afastado') return true;
  // Afastado pelo INSS (11/12/2026): some da grade e do papel como
  // qualquer afastado do periodo todo - nao se conta com ele, e quando
  // voltar o status volta para ativo. O aviso no alto diz quem saiu.
  return !Regras.foraDoPeriodoTodo(f, primeiroDia(), ultimoDia());
}

// Gente escondida e gente perigosa: a tela diz quem ficou de fora e
// por que, para ninguem achar que sumiu alguem por engano.
function avisoAfastados() {
  const temp = equipeDaUnidade().filter(f => f.tipo_contrato === 'temporario'
    && f.status !== 'desligado' && !naEscala(f));
  const txtTemp = temp.length ? `<div class="sub">Contrato temporario fora deste periodo
    (${temp.length === 1 ? 'nao aparece' : 'nao aparecem'} na escala):
    <strong>${temp.map(f => esc(nomeExibido(f.nome)) + ' ('
      + (f.contrato_fim && f.contrato_fim < primeiroDia() ? 'acabou em ' + dataBR(f.contrato_fim)
        : 'comeca em ' + dataBR(f.contrato_inicio)) + ')').join(', ')}</strong>.
    Renovou? Mude a data final do contrato na aba Equipe.</div>` : '';
  // aviso previo: quem sai dentro deste periodo e quem ja saiu antes dele
  const aviso = equipeDaUnidade().filter(f => f.status === 'aviso' && f.data_desligamento
    && f.tipo_contrato !== 'diarista' && f.data_desligamento <= ultimoDia());
  const saiDentro = aviso.filter(f => naEscala(f));
  const jaSaiu = aviso.filter(f => !naEscala(f));
  const txtAviso = (saiDentro.length ? `<div class="sub">Em aviso previo:
    <strong>${saiDentro.map(f => esc(nomeExibido(f.nome)) + ' (ultimo dia '
      + dataBR(f.data_desligamento) + ')').join(', ')}</strong>.
    Depois do ultimo dia aparece SC e o gerador nao escala.</div>` : '')
    + (jaSaiu.length ? `<div class="sub">Desligad${jaSaiu.length === 1 ? 'a' : 'as'} antes deste periodo
    (${jaSaiu.length === 1 ? 'nao aparece' : 'nao aparecem'} na escala):
    <strong>${jaSaiu.map(f => esc(nomeExibido(f.nome)) + ' (ultimo dia '
      + dataBR(f.data_desligamento) + ')').join(', ')}</strong>.</div>` : '');
  const fora = equipeDaUnidade().filter(f => f.status === 'afastado'
    && f.tipo_contrato !== 'diarista' && !naEscala(f));
  if (!fora.length) return txtTemp + txtAviso;
  return txtTemp + txtAviso + `<div class="sub">${fora.length === 1 ? 'Esta pessoa esta' : 'Estas pessoas estao'}
    afastada${fora.length === 1 ? '' : 's'} do comeco ao fim deste periodo e por isso
    ${fora.length === 1 ? 'nao aparece' : 'nao aparecem'} na escala:
    <strong>${fora.map(f => esc(nomeExibido(f.nome))).join(', ')}</strong>.
    Para ${fora.length === 1 ? 'ela voltar' : 'elas voltarem'} a aparecer, mude o status
    na aba Equipe ou preencha as datas do afastamento.</div>`;
}

// Agrupamento por setor na aba Equipe.
let equipeAgrupada = true;
let equipeAberta = new Set();
function abrirFecharEquipe(id) {
  if (equipeAberta.has(id)) equipeAberta.delete(id); else equipeAberta.add(id);
  pintar();
}
function trocarAgrupamento(v) { equipeAgrupada = v; pintar(); }

// A planilha veio com uns nomes TODOS EM MAIUSCULA e outros nao. Isso so
// arruma como aparece na tela; no banco o nome continua como foi digitado.
const PARTICULAS = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'di', 'du', 'del']);
function nomeExibido(n) {
  const t = (n || '').trim();
  if (!t) return '—';
  if (t !== t.toUpperCase()) return t;          // ja esta misto: nao mexe
  return t.toLowerCase().split(/\s+/).map((p, i) =>
    i > 0 && PARTICULAS.has(p) ? p
      : p.replace(/(^|[.'\u2019-])([a-z\u00e0-\u00ff])/g, (_, a, b) => a + b.toUpperCase())
  ).join(' ');
}

function telaEquipe() {
  const cargos = cargosDaUnidade();
  const todos = equipeDaUnidade().map(comCargoDeHoje);

  // placar: quadro previsto x contratados x postos cobertos por diaria
  // afastado pelo INSS nao conta na equipe: o posto dele fica para diaria
  const efetivos = todos.filter(f => f.tipo_contrato !== 'diarista' && f.status !== 'desligado' && !Regras.ehAfastINSS(f) && !contratoAcabou(f));
  const diaristas = todos.filter(f => f.tipo_contrato === 'diarista' && f.status !== 'desligado');
  const previsto = cargos.reduce((s, x) => s + (x.pessoas_previstas || 0), 0);
  const emDiaria = Math.max(0, previsto - efetivos.length);
  const aConferir = efetivos.filter(f => !f.cadastro_conferido).length;

  // O filtro olha a situacao de HOJE: ferias marcadas para janeiro ainda
  // sao "ativo", e afastado nao entra em "Ativos e de ferias" (21/12/2026).
  let lista = todos;
  if (filtro.status === 'ativos') lista = lista.filter(f => ['ativo', 'ferias', 'aviso'].includes(situacaoHoje(f).sit));
  else if (filtro.status === 'conferir') lista = lista.filter(f => f.status !== 'desligado' && !f.cadastro_conferido);
  else if (filtro.status !== 'todos') lista = lista.filter(f => situacaoHoje(f).sit === filtro.status);
  if (filtro.setor) {
    const ids = cargos.filter(c => c.setor_id === filtro.setor).map(c => c.id);
    lista = lista.filter(f => ids.includes(f.cargo_id));
  }
  if (filtro.cargo) lista = lista.filter(f => f.cargo_id === filtro.cargo);
  if (filtro.texto) {
    const t = filtro.texto.toLowerCase();
    lista = lista.filter(f => [f.nome, f.nome_completo, f.cargo, f.funcao]
      .some(x => (x || '').toLowerCase().includes(t)));
  }

  // Colunas vazias para todo mundo so ocupam espaco: somem.
  const temTel = lista.some(f => f.telefone);
  const temAdm = lista.some(f => f.data_admissao);
  const opc = { temTel, temAdm, comSetor: !equipeAgrupada };

  const cabecalho = ['Nome']
    .concat(equipeAgrupada ? [] : ['Setor'])
    .concat(['Cargo', 'Escala', 'Turno'])
    .concat(temTel ? ['Telefone'] : [], temAdm ? ['Admissao'] : [])
    .concat(['Situacao', '']);

  // Buscar ou filtrar por cargo abre tudo: senao o resultado fica escondido.
  const tudoAberto = !!(filtro.texto || filtro.cargo);

  const grupos = setoresDaUnidade()
    .map(st => ({ st, gente: lista.filter(f => cargoDe(f.cargo_id)?.setor_id === st.id) }))
    .concat([{ st: null, gente: lista.filter(f => { const c = cargoDe(f.cargo_id); return !c || !setorDe(c.setor_id); }) }])
    .filter(g => g.gente.length);

  // Dentro do setor: a chefe antes das cozinheiras, as cozinheiras antes das auxiliares.
  grupos.forEach(g => g.gente.sort((a, b) =>
    (cargoDe(a.cargo_id)?.ordem || 99) - (cargoDe(b.cargo_id)?.ordem || 99)
    || (a.nome || '').localeCompare(b.nome || '', 'pt-BR')));

  const corpo = equipeAgrupada
    ? grupos.map(({ st, gente }) => {
        const chave = st ? st.id : 'sem-setor';
        const aberto = tudoAberto || equipeAberta.has(chave);
        const prev = st
          ? cargos.filter(c => c.setor_id === st.id).reduce((a, c) => a + (c.pessoas_previstas || 0), 0)
          : null;
        const efet = gente.filter(f => f.tipo_contrato !== 'diarista' && f.status !== 'desligado' && !Regras.ehAfastINSS(f) && !contratoAcabou(f)).length;
        const falta = prev !== null ? Math.max(0, prev - efet) : 0;
        const cab = `<tr class="clicavel linha-setor" onclick="abrirFecharEquipe('${chave}')">
          <td><span class="seta ${aberto ? 'aberta' : ''}">&rsaquo;</span>
              <strong>${esc(st ? st.nome : 'Sem setor')}</strong></td>
          <td colspan="${cabecalho.length - 1}"><span class="sub">${gente.length} pessoa${gente.length > 1 ? 's' : ''}${
            prev !== null ? ` &middot; quadro ${prev}` : ''}${
            falta ? ` &middot; <strong style="color:var(--av-txt)">${falta} em diaria</strong>` : ''}</span></td>
        </tr>`;
        return aberto ? cab + gente.map(f => linhaPessoa(f, opc)).join('') : cab;
      }).join('')
    : lista.map(f => linhaPessoa(f, opc)).join('');

  return `
    <div class="placar">
      <div class="bloco"><div class="n">${efetivos.length}</div><div class="r">contratados</div></div>
      <div class="bloco"><div class="n">${previsto}</div><div class="r">quadro previsto</div></div>
      <div class="bloco ${emDiaria ? 'alerta' : ''}"><div class="n">${emDiaria}</div><div class="r">postos cobertos por diaria</div></div>
      <div class="bloco"><div class="n">${diaristas.length}</div><div class="r">diaristas cadastradas</div></div>
      <div class="bloco ${aConferir ? 'alerta' : ''}"><div class="n">${aConferir}</div><div class="r">cadastros a conferir</div></div>
    </div>

    <div class="linha-tit">
      <h2 class="disp">Equipe</h2>
      <button class="btn-pri" onclick="abrirPessoa(null)">+ Nova pessoa</button>
    </div>

    <div class="filtros">
      <div class="chaveiro">
        <button class="${equipeAgrupada ? 'on' : ''}" onclick="trocarAgrupamento(true)">Por setor</button>
        <button class="${equipeAgrupada ? '' : 'on'}" onclick="trocarAgrupamento(false)">Lista corrida</button>
      </div>
      <input type="search" id="f-texto" placeholder="Buscar nome ou cargo..." value="${esc(filtro.texto)}"
             oninput="filtro.texto=this.value; pintar(); document.getElementById('f-texto').focus();">
      <select onchange="filtro.setor=this.value; filtro.cargo=''; pintar();">
        <option value="">Todos os setores</option>
        ${setoresDaUnidade().map(st => `<option value="${st.id}" ${filtro.setor === st.id ? 'selected' : ''}>${esc(st.nome)}</option>`).join('')}
      </select>
      <select onchange="filtro.cargo=this.value; pintar();">
        <option value="">Todos os cargos</option>
        ${cargos.map(c => `<option value="${c.id}" ${filtro.cargo === c.id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}
      </select>
      <select onchange="filtro.status=this.value; pintar();">
        ${[['ativos', 'Ativos e de ferias'], ['conferir', 'So os a conferir'], ['ativo', 'So ativos'],
           ['ferias', 'So de ferias'], ['afastado', 'So afastados'], ['aviso', 'So em aviso previo'],
           ['desligado', 'So desligados'], ['todos', 'Todos']]
          .map(([v, r]) => `<option value="${v}" ${filtro.status === v ? 'selected' : ''}>${r}</option>`).join('')}
      </select>
      <span class="sub">${lista.length} de ${todos.length}</span>
      ${equipeAgrupada && !tudoAberto ? `<button class="btn-mini" onclick="abrirTodosSetores()">
        ${equipeAberta.size ? 'Fechar todos' : 'Abrir todos'}</button>` : ''}
    </div>

    ${lista.length ? `
    <div class="tbox">
      <table>
        <thead><tr>${cabecalho.map(h => `<th${h === '' ? '' : ''}>${h}</th>`).join('')}</tr></thead>
        <tbody>${corpo}</tbody>
      </table>
    </div>` : '<div class="vazio">Ninguem com esse filtro.</div>'}

    ${emDiaria ? `<div class="sub">Os ${emDiaria} postos sem gente contratada sao cobertos por diaria.
      A escala vai planejar a diaria dia a dia, em vez de apontar erro.</div>` : ''}
  `;
}

function abrirTodosSetores() {
  if (equipeAberta.size) equipeAberta = new Set();
  else equipeAberta = new Set(setoresDaUnidade().map(st => st.id).concat('sem-setor'));
  pintar();
}

// Situacao da pessoa HOJE. A ficha guarda "ferias" ou "afastado" junto
// com o periodo; antes do inicio (ou depois do fim) ela esta trabalhando.
//   -> { sit: 'ativo'|'ferias'|'afastado'|'desligado', nota: texto curto }
function situacaoHoje(f) {
  const base = situacaoDoCadastro(f);
  // atestado de hoje: so quando o cadastro diz ativo (ferias e INSS mandam mais)
  const hoje = new Date().toLocaleDateString('en-CA');
  if (base.sit === 'ativo' && Regras.emAtestado && Regras.emAtestado(f, hoje)) {
    return { sit: 'afastado', nota: `atestado ate ${dataBR(f.atestado_fim)}` };
  }
  if (base.sit === 'ativo' && f.atestado_inicio && f.atestado_fim && hoje < f.atestado_inicio) {
    const n = `atestado de ${dataBR(f.atestado_inicio)} a ${dataBR(f.atestado_fim)}`;
    return { sit: 'ativo', nota: base.nota ? base.nota + '; ' + n : n };
  }
  return base;
}

function situacaoDoCadastro(f) {
  const st0 = situacaoDaFicha(f);
  // aviso previo: ate o ultimo dia trabalhado ela esta em aviso; depois,
  // desligada - sem ninguem precisar voltar na ficha para trocar
  if (st0.sit === 'aviso') {
    const hoje = new Date().toLocaleDateString('en-CA');
    const d = f.data_desligamento;
    if (d && hoje > d) return { sit: 'desligado', nota: `ultimo dia ${dataBR(d)}` };
    return { sit: 'aviso', nota: d ? `ultimo dia ${dataBR(d)}` : 'sem o ultimo dia' };
  }
  // contrato temporario: depois do fim a pessoa ja nao e da casa
  if (f.tipo_contrato !== 'temporario' || st0.sit === 'desligado') return st0;
  const hoje = new Date().toLocaleDateString('en-CA');
  if (f.contrato_fim && hoje > f.contrato_fim) {
    return { sit: 'desligado', nota: `contrato acabou em ${dataBR(f.contrato_fim)}` };
  }
  const n = f.contrato_inicio && hoje < f.contrato_inicio
    ? `contrato comeca em ${dataBR(f.contrato_inicio)}`
    : f.contrato_fim ? `contrato ate ${dataBR(f.contrato_fim)}` : '';
  return n ? { sit: st0.sit, nota: st0.nota ? st0.nota + '; ' + n : n } : st0;
}

function situacaoDaFicha(f) {
  const st = f.status || 'ativo';
  if (st !== 'ferias' && st !== 'afastado') return { sit: st, nota: '' };
  const hoje = new Date().toLocaleDateString('en-CA');      // AAAA-MM-DD, hora local
  const ini = f.ferias_inicio, fim = f.ferias_fim;
  const nome = st === 'ferias' ? 'ferias' : 'afastado';
  if (Regras.ehAfastINSS(f)) {
    if (ini && hoje < ini) return { sit: 'ativo', nota: `afastado a partir de ${dataBR(ini)}` };
    return { sit: 'afastado', nota: ini ? `desde ${dataBR(ini)}` : '' };
  }
  if (!ini || !fim) return { sit: st, nota: '' };
  if (hoje < ini) return { sit: 'ativo', nota: `${nome} de ${dataBR(ini)} a ${dataBR(fim)}` };
  if (hoje > fim) return { sit: 'ativo', nota: '' };
  return { sit: st, nota: `ate ${dataBR(fim)}` };
}

function linhaPessoa(f, opc = {}) {
  const { temTel = true, temAdm = true, comSetor = true } = opc;
  const c = cargoDe(f.cargo_id);
  const st = c ? setorDe(c.setor_id) : null;
  const cod = turnoDe(f.turno_fixo || f.turno_padrao, f.unidade_id);
  const sh = situacaoHoje(f);
  const sit = ({
    ativo: '<span class="tag t-ok">ativo</span>',
    ferias: '<span class="tag t-av">ferias</span>',
    afastado: '<span class="tag t-av">afastado</span>',
    aviso: '<span class="tag t-av">aviso previo</span>',
    desligado: '<span class="tag t-off">desligado</span>',
  }[sh.sit] || '') + (sh.nota ? ` <span class="sub">${esc(sh.nota)}</span>` : '');
  const dia = f.tipo_contrato === 'diarista' ? ' <span class="tag t-dia">diarista</span>' : '';
  const exp = f.tipo_contrato === 'experiencia' ? ' <span class="tag t-av">experiencia</span>'
    : f.tipo_contrato === 'temporario' ? ' <span class="tag t-av">temporario</span>' : '';
  // "a conferir" esta em quase todo mundo: vira um pingo, nao uma etiqueta.
  const falta = !f.cadastro_conferido
    ? '<span class="pingo" title="o RH ainda nao conferiu este cadastro"></span>' : '';
  const fixo = f.turno_fixo ? ' <span class="tag t-off" title="turno fixo: o gerador nao muda">fixo</span>' : '';
  const lim = f.hora_limite ? ` <span class="tag t-off" title="nao pode sair depois das ${hhmm(f.hora_limite)}">ate ${hhmm(f.hora_limite)}</span>` : '';
  return `<tr class="clicavel" onclick="abrirPessoa('${f.id}')">
    <td class="${comSetor ? '' : 'recuo'} nome">${falta}${esc(nomeExibido(f.nome_completo || f.nome))}${dia}${exp}${fixo}${lim}</td>
    ${comSetor ? `<td>${esc(st?.nome || '—')}</td>` : ''}
    <td>${esc(c?.nome || f.cargo || '—')}${f._cargoNovo ? ` <span class="sub">vai para
      ${esc(cargoDe(f._cargoNovo)?.nome || '?')} em ${dataBR(Regras.maisDias(f.cargo_anterior_ate, 1))}</span>` : ''}</td>
    <td>${esc(rotuloEscala(f))}</td>
    <td>${cod ? `<span class="cod" title="${esc(nomeTurno(cod.codigo, true))}"
      style="background:${esc(cod.cor)}">${esc(cod.codigo)}</span>` : '—'}</td>
    ${temTel ? `<td>${esc(f.telefone || '—')}</td>` : ''}
    ${temAdm ? `<td>${f.data_admissao ? dataBR(f.data_admissao) : '—'}</td>` : ''}
    <td>${sit}</td>
    <td style="text-align:right">&rsaquo;</td>
  </tr>`;
}

// Os cargos de uma unidade, para o select do cadastro. Fora daqui a
// pessoa so se via na unidade aberta na tela, e nao havia como mover
// ninguem de uma loja para a outra.
function cargosParaPessoa(unidadeId, escolhido) {
  const setores = SETORES.filter(s => s.unidade_id === unidadeId).map(s => s.id);
  return '<option value="">&mdash; sem cargo &mdash;</option>'
    + CARGOS.filter(c => setores.includes(c.setor_id))
      .map(c => `<option value="${c.id}" ${escolhido === c.id ? 'selected' : ''}>
        ${esc(setorDe(c.setor_id)?.nome || '')} &rsaquo; ${esc(c.nome)}</option>`).join('');
}

function mudouUnidadeDaPessoa() {
  const u = document.getElementById('p-unidade').value;
  document.getElementById('p-cargo').innerHTML = cargosParaPessoa(u, null);
  const av = document.getElementById('p-aviso-uni');
  if (av) av.style.display = (u === unidadeAtual) ? 'none' : 'block';
}

// Abrir a ficha busca os dados FRESCOS do banco antes de montar o
// formulario. Motivo: salvar manda a ficha inteira, nao so o campo
// mexido. Se a pagina estiver aberta ha horas, o que ela tem na
// memoria pode estar velho - e salvar um campo so desfaz calado tudo
// que mudou no meio tempo. Foi o que aconteceu em 09/12/2026: ajustar
// o turno de entrada devolveu o Grupo de dias e a escala antigos do
// Salao inteiro.
async function abrirPessoa(id) {
  if (id) {
    try {
      const [fresca] = await sel('rh_funcionarios', '*', q => q.eq('id', id));
      if (fresca) {
        const i = EQUIPE.findIndex(x => x.id === id);
        if (i >= 0) EQUIPE[i] = fresca; else EQUIPE.push(fresca);
      }
      CARGOS = await sel('escala_cargos', '*', q => q.order('ordem'));
    } catch (e) {
      // sem rede: abre com o que tem, melhor do que nao abrir
      toast('Nao deu para conferir a ficha no banco agora. '
          + 'Se a pagina esta aberta ha muito tempo, recarregue antes de salvar.', 'erro');
    }
  }
  const f = id ? EQUIPE.find(x => x.id === id) : null;
  const uniDela = f?.unidade_id || unidadeAtual;
  const turnosTrab = TURNOS.filter(t => t.unidade_id === unidadeAtual && t.trabalha);
  // mudanca de cargo: marcada (ainda nao chegou) ou ja passada (historico)
  const mud = mudancaDeCargo(f);
  apagarHistCargo = false;
  // Blocos da ficha. Situacao abre sozinha so para quem nao esta ativo ou
  // tem atestado; Mais opcoes comeca fechado e diz no titulo o que esta
  // preenchido la dentro, para nada ficar escondido sem aviso.
  const rotSituacao = { ativo: 'Ativo', ferias: 'De ferias', afastado: 'Afastado',
    aviso: 'Aviso previo', desligado: 'Desligado' };
  const comAtestado = !!(f && (f.atestado_inicio || f.atestado_fim));
  const situacaoAberta = !!(f && ((f.status && f.status !== 'ativo') || comAtestado));
  const situacaoResumo = (rotSituacao[f?.status || 'ativo'] || f?.status || '')
    + (f?.status === 'aviso' && f?.data_desligamento ? ' · ultimo dia ' + dataBR(f.data_desligamento) : '')
    + (comAtestado ? ' · com atestado' : '');
  const rodizioMarcado = (() => {
    let r = f?.folgas_rodizio;
    if (typeof r === 'string') { try { r = JSON.parse(r); } catch (e) { r = null; } }
    return !!(r && (r.semanas || []).some(s => s && s.length));
  })();
  const maisPreenchidos = [
    f?.hora_limite && 'nao sai depois de ' + hhmm(f.hora_limite),
    f?.carrega_mesa && 'carrega mesa',
    f?.grupo_festa && 'grupo de fim de ano',
    rodizioMarcado && 'folgas fixas',
  ].filter(Boolean);

  modal(f ? esc(nomeExibido(f.nome_completo || f.nome)) : 'Nova pessoa', `
    <details class="ficha-bloco" data-bloco="dados" open>
      <summary><span>Dados</span></summary>
      <div class="campos">
        <div class="campo largo">
          <label>Nome completo (folha)</label>
          <input id="p-nome-completo" value="${esc(f?.nome_completo || '')}"
                 placeholder="como esta na carteira e na folha de colaboradores">
        </div>
        <div class="campo largo">
          <label>Nome na escala</label>
          <input id="p-nome" value="${esc(f?.nome || '')}" placeholder="nome curto">
          <small class="dica">E este que aparece na grade, no mural e na impressao.
            Deixe curto: nome completo nao cabe no quadradinho.</small>
        </div>
        <div class="campo largo">
          <label>Funcao na folha</label>
          <input id="p-funcao" value="${esc(f?.funcao || '')}"
                 placeholder="ex.: AUXILIAR DE COZINHA JUNIOR II">
          <small class="dica">So registro do RH, com o nivel do plano de cargos.
            Quem manda na escala e o cargo escolhido abaixo.</small>
        </div>
        <div class="campo">
          <label>Unidade</label>
          <select id="p-unidade" onchange="mudouUnidadeDaPessoa()">
            ${UNIDADES.map(u => `<option value="${u.id}" ${uniDela === u.id ? 'selected' : ''}>${esc(nomeUnidade(u.id))}</option>`).join('')}
          </select>
        </div>
        <div class="campo">
          <label>Cargo</label>
          <select id="p-cargo" onchange="mudouEscala()">${cargosParaPessoa(uniDela, mud.marcada ? mud.de : f?.cargo_id)}</select>
        </div>
        ${temCargoAnterior() ? `<div class="campo largo" id="box-cargo-novo">
          <label>Mudanca de cargo marcada</label>
          <div class="par-data">
            <select id="p-cargo-novo" onchange="mudouEscala()">${cargosParaPessoa(uniDela, mud.marcada ? mud.para : null)
              .replace('&mdash; sem cargo &mdash;', 'nenhuma mudanca marcada')}</select>
            <span>a partir de</span>
            <input type="date" id="p-cargo-desde" value="${mud.marcada ? mud.desde : ''}">
            <button type="button" class="btn-lixo" onclick="limparMudancaCargo()"
                    title="Desmarcar a mudanca">&times;</button>
          </div>
          <small class="dica">Marque antes de a mudanca acontecer. Ate a vespera ela fica no
            Cargo de cima; dessa data em diante aparece, conta e sai impressa no cargo novo.
            A escala de antes continua no cargo antigo (o registro que o RH consulta).
            Escala e turnos mais abaixo ja sao os do cargo novo.</small>
          ${mud.passada ? `<small class="dica" id="dica-hist-cargo">Mudou de cargo em ${dataBR(mud.desde)}:
            ate ${dataBR(f.cargo_anterior_ate)} era ${esc(cargoDe(mud.de)?.nome || '?')} - a escala
            desses dias continua nesse cargo.
            <a href="#" onclick="apagarHistoricoCargo();return false">apagar</a></small>` : ''}
        </div>` : ''}
        <div class="campo largo" id="p-aviso-uni"
             style="display:${uniDela === unidadeAtual ? 'none' : 'block'}">
          <div class="vazio aviso" style="text-align:left">Esta pessoa fica em
            <strong>outra unidade</strong>, nao na que voce tem aberta. Ao salvar ela sai
            desta tela e passa a aparecer la. A escala ja feita nao se mexe: dia lancado
            continua no banco.</div>
        </div>
        <div class="campo">
          <label>Tipo de contrato</label>
          <select id="p-contrato" onchange="mudouContrato()">
            ${[['efetivo', 'Efetivo'], ['experiencia', 'Experiencia'], ['diarista', 'Diarista']]
              .concat(temContrato() || f?.tipo_contrato === 'temporario' ? [['temporario', 'Temporario']] : [])
              .map(([v, r]) => `<option value="${v}" ${(f?.tipo_contrato || 'efetivo') === v ? 'selected' : ''}>${r}</option>`).join('')}
          </select>
        </div>
        ${temContrato() ? `<div class="campo largo" id="box-contrato">
          <label>Periodo do contrato temporario</label>
          <div class="par-data">
            <input type="date" id="p-contr-ini" value="${esc(f?.contrato_inicio || '')}">
            <span>ate</span>
            <input type="date" id="p-contr-fim" value="${esc(f?.contrato_fim || '')}">
          </div>
          <small class="dica">Antes do inicio e depois do fim ela aparece na escala como
            <strong>SC (sem contrato)</strong> e o gerador nao escala; se o contrato nao pega
            o periodo da escala, ela nem aparece. Renovou: mude a data final.
            O inicio pode ficar em branco se ela ja esta trabalhando.</small>
        </div>` : ''}
        <div class="campo">
          <label>Data de admissao</label>
          <input type="date" id="p-admissao" value="${esc(f?.data_admissao || '')}">
        </div>
        <div class="campo">
          <label>Telefone</label>
          <input id="p-telefone" value="${esc(f?.telefone || '')}" placeholder="(92) 90000-0000">
        </div>
        <div class="campo largo">
          <label>Observacao</label>
          <textarea id="p-obs">${esc(f?.observacao || '')}</textarea>
          <div class="sub">Aparece so nesta tela. Nao escreva aqui motivo de saude nem assunto
            pessoal de ninguem: para horario restrito, use o turno fixo acima, que guarda o horario
            e nao guarda a razao.</div>
        </div>
      </div>
    </details>
    <details class="ficha-bloco" data-bloco="situacao" ${situacaoAberta ? 'open' : ''}>
      <summary><span>Situacao</span><span class="resumo">${esc(situacaoResumo)}</span></summary>
      <div class="campos">
        <div class="campo">
          <label>Situacao</label>
          <select id="p-status" onchange="mudouStatus()">
            ${[['ativo', 'Ativo'], ['ferias', 'De ferias'], ['afastado', 'Afastado'],
               ['aviso', 'Aviso previo / desligamento'], ['desligado', 'Desligado']]
              .map(([v, r]) => `<option value="${v}" ${(f?.status || 'ativo') === v ? 'selected' : ''}>${r}</option>`).join('')}
          </select>
        </div>
        <div class="campo" id="box-desl">
          <label>Ultimo dia trabalhado</label>
          <input type="date" id="p-desl" value="${esc(f?.data_desligamento || '')}" onchange="mudouStatus()">
          <small class="dica" id="dica-desl">Ate esse dia ela segue na escala normal. Do dia
            seguinte em diante aparece SC, o gerador nao escala e ela sai da conta da equipe:
            fica desligada sozinha, sem precisar voltar aqui.</small>
        </div>
        <div class="campo largo" id="box-afast">
          <label>Periodo de afastamento</label>
          <div class="par-data">
            <input type="date" id="p-afast-ini" value="${esc(f?.ferias_inicio || '')}">
            <span>ate</span>
            <input type="date" id="p-afast-fim" value="${esc(f?.ferias_fim || '')}">
            <button type="button" class="btn-lixo" onclick="limparAfastamento()"
                    title="Apagar as datas">&times;</button>
          </div>
          <small class="dica" id="dica-afast"></small>
          <label style="margin-top:8px">Motivo do afastamento</label>
          <select id="p-afast-tipo">
            <option value="" ${!f?.afastamento_tipo ? 'selected' : ''}>Comum (atestado) &mdash; aparece como AT</option>
            <option value="inss" ${f?.afastamento_tipo === 'inss' ? 'selected' : ''}>Afastamento INSS, sem previsao de volta &mdash; aparece como AF</option>
            <option value="outros" ${f?.afastamento_tipo === 'outros' ? 'selected' : ''}>Outros, sem previsao de volta &mdash; aparece como AF</option>
          </select>
          <small class="dica">No afastamento pelo INSS ou em Outros basta a data de inicio (ou nenhuma).
            A pessoa aparece na escala como AF, nao conta na equipe e nao gera aviso.
            Vale para a situacao <strong>Afastado</strong>.</small>
        </div>
        ${temAtestado() ? `<div class="campo largo" id="box-atestado">
          <label>Atestado</label>
          <div class="par-data">
            <input type="date" id="p-atest-ini" value="${esc(f?.atestado_inicio || '')}">
            <span>ate</span>
            <input type="date" id="p-atest-fim" value="${esc(f?.atestado_fim || '')}">
            <button type="button" class="btn-lixo" onclick="limparAtestado()"
                    title="Apagar as datas">&times;</button>
          </div>
          <small class="dica">Nesses dias ela aparece como AT e o gerador nao escala. Nao precisa
            mudar a situacao: vale mesmo para quem esta Ativo ou tem ferias marcadas.
            Se cair dentro das ferias, nesses dias fica FE.</small>
        </div>` : ''}
      </div>
    </details>
    <details class="ficha-bloco" data-bloco="trabalho" open>
      <summary><span>Como trabalha</span></summary>
      <div class="campos">
        <div class="campo" id="box-escala">
          <label>Escala</label>
          <select id="p-escala" onchange="mudouEscala()"
                  ${cargoDe(f?.cargo_id)?.tipo_escala ? 'disabled' : ''}>
            <option value="5x2" ${(f?.tipo_escala || '5x2') === '5x2' ? 'selected' : ''}>5x2 — 5 dias, 2 folgas</option>
            <option value="4x3" ${f?.tipo_escala === '4x3' ? 'selected' : ''}>4x3 — 4 dias, 3 folgas</option>
            <option value="ate4" ${f?.tipo_escala === 'ate4' ? 'selected' : ''}>Ate 4 dias — no maximo 4 dias, com folga extra</option>
            <option value="12x36" ${f?.tipo_escala === '12x36' ? 'selected' : ''}>12x36 — trabalha um dia, folga o seguinte</option>
          </select>
          <small class="dica" id="dica-escala"></small>
        </div>
        <div class="campo" id="box-grupo">
          <label>Grupo de dias (folga junto)</label>
          <input id="p-grupo" list="lista-grupos" value="${esc(f?.grupo_dias || '')}"
                 placeholder="ex.: Almoco">
          <datalist id="lista-grupos">
            ${gruposUsados().map(g => `<option value="${esc(g)}">`).join('')}
          </datalist>
          <small class="dica">Quem tem o mesmo grupo o gerador tenta botar para
            trabalhar e folgar nos mesmos dias. Diz o DIA, nao a hora de entrada:
            a hora e o Turno de sempre, logo ao lado.</small>
        </div>
        <div class="campo" id="box-turno">
          <label>Turno de sempre</label>
          <select id="p-turno">
            <option value="">—</option>
            ${turnosTrab.map(t => `<option value="${t.codigo}" ${f?.turno_padrao === t.codigo ? 'selected' : ''}>${esc(t.codigo)} — ${esc(t.nome)} ${hhmm(t.hora_inicio)} as ${hhmm(t.hora_fim)}</option>`).join('')}
          </select>
          <small class="dica">O horario dela. O gerador so usa outro se ela estiver em
            rodizio, na 12x36 ou com mais turnos marcados em "Turnos que ela pode receber".
            Posto a mao em outro horario, vira aviso.</small>
          ${(() => {
            const s = setorDe(cargoDe(f?.cargo_id)?.setor_id);
            return s?.rodizio_turno
              ? `<small class="dica">O setor <strong>${esc(s.nome)}</strong> esta em rodizio
                   da hora de entrada: o gerador escolhe o horario dia a dia e nao usa este
                   campo. Ele fica guardado e volta a valer se o rodizio for desligado.</small>`
              : '';
          })()}
        </div>
        <div class="campo" id="box-fixo">
          <label>Turno fixo</label>
          <select id="p-fixo">
            <option value="">— o gerador escolhe —</option>
            ${turnosTrab.map(t => `<option value="${t.codigo}" ${f?.turno_fixo === t.codigo ? 'selected' : ''}>${esc(t.codigo)} — ${hhmm(t.hora_inicio)} as ${hhmm(t.hora_fim)}</option>`).join('')}
          </select>
          <small class="dica">Trava: ela nunca recebe outro horario, nem no rodizio nem com
            a lista de turnos. Posto a mao em outro horario, vira erro. Use para horario
            restrito. Em branco, vale o Turno de sempre.</small>
        </div>
        <div class="campo largo">
          <label>Turnos que ela pode receber</label>
          <div style="display:flex;flex-wrap:wrap;gap:12px;padding-top:4px">
            ${turnosTrab.map(t => `<label class="check" style="font-size:15px">
              <input type="checkbox" class="p-turno-ok" value="${esc(t.codigo)}"
                     ${(f?.turnos_permitidos || []).includes(t.codigo) ? 'checked' : ''}>
              <span><span class="cod" style="background:${esc(t.cor || '#78857f')}">${esc(t.codigo)}</span>
                ${esc(t.nome)}${t.especial ? ' <strong>(de pessoa nomeada)</strong>' : ''}</span>
            </label>`).join('')}
          </div>
          <div class="sub" style="margin-top:4px">Nenhum marcado = so o <strong>Turno de sempre</strong>
            dela. Marque aqui quando ela puder fazer mais de um horario
            (a aux. de cozinha que cobre a chefe no Intermediario, por exemplo) -
            e entao marque tambem o horario normal dela, senao ele sai da lista.
            Os turnos <strong>de pessoa nomeada</strong> (C, D, L) so saem para quem estiver marcado
            aqui: marque a aux. de cozinha que cobre a chefe (C), a cozinheira folguista do
            delivery (D) e os despachantes do delivery que cobrem a loja (L).</div>
        </div>
        <div class="campo largo">
          <label>Pode folgar em</label>
          <div style="display:flex;flex-wrap:wrap;gap:10px;padding-top:4px">
            ${DIAS.map((d, i) => `<label class="check" style="font-size:15px">
              <input type="checkbox" class="p-folga" value="${i}" ${(f?.dias_folga_permitidos || []).includes(i) ? 'checked' : ''}>
              <span>${d}</span></label>`).join('')}
          </div>
          <div class="sub" style="margin-top:4px">Nenhum marcado = pode folgar em qualquer dia.</div>
        </div>
        <div class="campo">
          <label>Folgas emendadas</label>
          <select id="p-emendada">
            ${[['preferencia', 'Preferencia (juntas se der)'], ['obrigatorio', 'Obrigatorio (sempre juntas)'], ['indiferente', 'Indiferente']]
              .map(([v, r]) => `<option value="${v}" ${(f?.folga_emendada || 'preferencia') === v ? 'selected' : ''}>${r}</option>`).join('')}
          </select>
          <div class="sub">As 2 folgas da semana uma ao lado da outra.</div>
        </div>
      </div>
    </details>
    <details class="ficha-bloco" data-bloco="mais" >
      <summary><span>Mais opcoes</span><span class="resumo">${maisPreenchidos.length ? 'preenchido: ' + esc(maisPreenchidos.join(', ')) : 'nada preenchido'}</span></summary>
      <div class="campos">
        <div class="campo">
          <label>Nao pode sair depois de</label>
          <input type="time" id="p-limite" value="${hhmm(f?.hora_limite)}">
        </div>
        <div class="campo">
          <label>Carga pesada</label>
          <label class="check" style="margin-top:8px">
            <input type="checkbox" id="p-carrega" ${f?.carrega_mesa ? 'checked' : ''}>
            <span>Pode <strong>carregar mesa</strong></span>
          </label>
          <div class="sub">Marque quem realmente pode pegar peso. No cadastro do setor
            (Cadastro &rsaquo; Setores) voce diz quantas dessas cada horario precisa ter.</div>
        </div>
        <div class="campo">
          <label>Grupo de fim de ano</label>
          <select id="p-grupo-festa">
            ${[['', 'Pelo turno de sempre'], ['natal', 'Natal (24 e 25/12)'], ['ano_novo', 'Ano Novo (31/12 e 01/01)']]
              .map(([v, r]) => `<option value="${v}" ${(f?.grupo_festa || '') === v ? 'selected' : ''}>${r}</option>`).join('')}
          </select>
          <div class="sub">Pelo turno: quem e do jantar trabalha no Natal, quem e do almoco
            no Ano Novo. Escolha o outro grupo para quem cobre alguem: as duas pessoas
            nunca ficam no mesmo grupo.</div>
        </div>
        <div class="campo largo">
          <label>Folgas fixas em rodizio</label>
          ${(() => {
            const r = (() => { let r = f?.folgas_rodizio; if (typeof r === 'string') { try { r = JSON.parse(r); } catch (e) { r = null; } } return r || {}; })();
            const sem = r.semanas || [];
            const linha = (k) => `<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding-top:4px">
              <span style="min-width:72px">Semana ${k + 1}</span>
              ${DIAS.map((d, i) => `<label class="check" style="font-size:15px">
                <input type="checkbox" class="p-rod${k}" value="${i}" ${(sem[k] || []).includes(i) ? 'checked' : ''}>
                <span>${d}</span></label>`).join('')}</div>`;
            return linha(0) + linha(1) + `<div style="display:flex;gap:8px;align-items:center;padding-top:6px">
              <span>A semana 1 e a que comeca no domingo</span>
              <input type="date" id="p-rod-ini" value="${esc(r.inicio || '')}" style="max-width:170px"></div>`;
          })()}
          <div class="sub" style="margin-top:4px">Para quem nao escolhe folga: o gerador poe a
            folga sempre nestes dias, alternando semana 1 e semana 2 (o estoque). Deixe tudo
            desmarcado para o normal.</div>
        </div>
      </div>
    </details>
    <div class="campos">
      <div class="campo largo">
        <label class="check">
          <input type="checkbox" id="p-conferido" ${f?.cadastro_conferido ? 'checked' : ''}>
          <span>Cadastro conferido pelo RH</span>
        </label>
      </div>
    </div>
  `, `
    ${f ? `<button class="btn-mini btn-perigo" onclick="excluirPessoa('${f.id}')">Excluir</button>` : '<span></span>'}
    <div style="display:flex;gap:10px">
      <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" onclick="salvarPessoa(${f ? `'${f.id}'` : 'null'})">Salvar</button>
    </div>
  `);
  mudouContrato();
  mudouStatus();
}

// Diarista nao tem escala fixa nem grupo de dias: e contratada por dia.
function mudouContrato() {
  const diar = document.getElementById('p-contrato')?.value === 'diarista';
  const bc = document.getElementById('box-contrato');
  if (bc) bc.style.display = document.getElementById('p-contrato')?.value === 'temporario' ? '' : 'none';
  ['box-escala', 'box-grupo', 'box-fixo'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = diar ? 'none' : '';
  });
  if (!diar) mudouEscala();
}

// A escala de trabalho e do cargo. Este campo e so o espelho dele:
// mudou o cargo de 4x3 para 12x36, a ficha de todo mundo acompanha
// sozinha. So fica editavel se o cargo nao disser nada.
function mudouEscala() {
  const sel = document.getElementById('p-escala');
  const dica = document.getElementById('dica-escala');
  const c = cargoDe(document.getElementById('p-cargo-novo')?.value
                    || document.getElementById('p-cargo')?.value);

  if (sel) {
    sel.disabled = !!(c && c.tipo_escala);
    if (c && c.tipo_escala) sel.value = c.tipo_escala;
  }
  if (dica) {
    dica.textContent = (c && c.tipo_escala)
      ? `Vem do cargo ${c.nome}. Para mudar a escala desta pessoa, `
        + `mude a do cargo - vale para todo mundo dele de uma vez.`
      : 'O cargo dela nao define escala, entao vale a escolhida aqui.';
  }
}

// Ferias e afastamento quase nunca pegam a escala inteira. Com as datas
// preenchidas a pessoa continua na escala e so sai nos dias do periodo;
// sem as datas ela fica de fora do comeco ao fim, como era antes.
function mudouStatus() {
  const st = document.getElementById('p-status')?.value;
  const box = document.getElementById('box-afast');
  if (!box) return;
  const vale = st === 'ferias' || st === 'afastado';
  box.style.display = vale ? '' : 'none';
  const lab = box.querySelector('label');
  if (lab) lab.textContent = st === 'afastado' ? 'Periodo do afastamento' : 'Periodo das ferias';
  const dica = document.getElementById('dica-afast');
  if (dica) {
    dica.textContent = st === 'afastado'
      ? 'Nesses dias ela aparece como AT e o gerador nao escala. Em branco, fica fora da escala inteira.'
      : 'Nesses dias ela aparece como FE e o gerador nao escala. Em branco, fica fora da escala inteira.';
  }
  if (!vale) limparAfastamento();
  // aviso previo: o ultimo dia trabalhado. Em Desligado o campo fica so
  // para registro; nas outras situacoes some e e apagado ao salvar.
  const bd = document.getElementById('box-desl');
  if (bd) {
    bd.style.display = st === 'aviso' || st === 'desligado' ? '' : 'none';
    const dd = document.getElementById('dica-desl');
    if (dd) dd.style.display = st === 'aviso' ? '' : 'none';
  }
  // o titulo do bloco Situacao acompanha a escolha
  const rs = document.querySelector('.ficha-bloco[data-bloco="situacao"] .resumo');
  const sel = document.getElementById('p-status');
  if (rs && sel) {
    const atest = document.getElementById('p-atest-ini')?.value || document.getElementById('p-atest-fim')?.value;
    const desl = sel.value === 'aviso' && document.getElementById('p-desl')?.value;
    rs.textContent = (sel.value === 'aviso' ? 'Aviso previo' : (sel.options[sel.selectedIndex]?.text || ''))
      + (desl ? ' · ultimo dia ' + dataBR(desl) : '') + (atest ? ' · com atestado' : '');
  }
}

// O banco guarda a mudanca assim: cargo_id = o cargo NOVO, e
// cargo_anterior_id ate cargo_anterior_ate (a vespera). A tela mostra do
// jeito que se pensa: Cargo = o de hoje, e a mudanca marcada para a data.
function mudancaDeCargo(f) {
  if (!f || !f.cargo_anterior_id || !f.cargo_anterior_ate) return {};
  const hoje = new Date().toLocaleDateString('en-CA');
  const desde = Regras.maisDias(f.cargo_anterior_ate, 1);
  const r = { de: f.cargo_anterior_id, para: f.cargo_id, desde };
  if (hoje <= f.cargo_anterior_ate) r.marcada = true; else r.passada = true;
  return r;
}
let apagarHistCargo = false;
function limparMudancaCargo() {
  const a = document.getElementById('p-cargo-novo'), b = document.getElementById('p-cargo-desde');
  if (a) a.value = ''; if (b) b.value = '';
  mudouEscala();
}
function apagarHistoricoCargo() {
  apagarHistCargo = true;
  const d = document.getElementById('dica-hist-cargo');
  if (d) d.textContent = 'O historico da mudanca sera apagado ao salvar.';
}
// O cargo que hoje vale para a pessoa (a lista da Equipe).
function comCargoDeHoje(f) {
  const hoje = new Date().toLocaleDateString('en-CA');
  return Regras.noCargoAnterior(f, hoje) ? Object.assign({}, f, { cargo_id: f.cargo_anterior_id, _cargoNovo: f.cargo_id }) : f;
}

// As colunas cargo_anterior_id/cargo_anterior_ate chegaram em 21/12/2026
// (SQL_ESCALA_CARGO_ANTERIOR.sql). Antes do SQL o campo nem aparece.
function temCargoAnterior() {
  return (EQUIPE || []).some(x => x && Object.prototype.hasOwnProperty.call(x, 'cargo_anterior_id'));
}

function limparAtestado() {
  const a = document.getElementById('p-atest-ini'), b = document.getElementById('p-atest-fim');
  if (a) a.value = ''; if (b) b.value = '';
}

// As colunas atestado_inicio/atestado_fim chegaram em 21/12/2026
// (SQL_ESCALA_ATESTADO.sql). Antes do SQL rodar o campo nem aparece.
function temAtestado() {
  return (EQUIPE || []).some(x => x && Object.prototype.hasOwnProperty.call(x, 'atestado_inicio'));
}

// As colunas contrato_inicio/contrato_fim e o tipo "temporario" chegaram
// em 22/12/2026 (SQL_ESCALA_TEMPORARIO.sql). Antes do SQL nada aparece.
function temContrato() {
  return (EQUIPE || []).some(x => x && Object.prototype.hasOwnProperty.call(x, 'contrato_fim'));
}
// temporario cujo contrato ja acabou, ou aviso previo que ja passou do
// ultimo dia: nao conta mais na equipe
function contratoAcabou(f) {
  const hoje = new Date().toLocaleDateString('en-CA');
  if (f && f.status === 'aviso' && f.data_desligamento && f.data_desligamento < hoje) return true;
  return !!(f && f.tipo_contrato === 'temporario' && f.contrato_fim
    && f.contrato_fim < hoje);
}

function limparAfastamento() {
  const a = document.getElementById('p-afast-ini'), b = document.getElementById('p-afast-fim');
  if (a) a.value = ''; if (b) b.value = '';
}

async function salvarPessoa(id) {
  if (!(await garantirSessao())) return;
  const v = (x) => document.getElementById(x).value.trim();
  const nome = v('p-nome');
  if (!nome) { toast('Informe o nome.', 'erro'); return; }

  const contrato = v('p-contrato');
  const diar = contrato === 'diarista';
  const comContrato = temContrato() && !!document.getElementById('p-contr-fim');
  const ctIni = comContrato && contrato === 'temporario' ? v('p-contr-ini') : '';
  const ctFim = comContrato && contrato === 'temporario' ? v('p-contr-fim') : '';
  if (contrato === 'temporario' && !comContrato) {
    toast('Falta rodar o SQL do contrato temporario.', 'erro'); return;
  }
  if (contrato === 'temporario' && !ctFim) {
    toast('Contrato temporario: informe a data em que o contrato acaba.', 'erro'); return;
  }
  if (ctIni && ctFim && ctFim < ctIni) {
    toast('A data final do contrato e anterior a inicial.', 'erro'); return;
  }
  const aIni = v('p-afast-ini'), aFim = v('p-afast-fim');
  const afTipo = v('p-afast-tipo');
  // INSS e Outros: afastamento sem data de volta, o mesmo rito
  const semVolta = afTipo === 'inss' || afTipo === 'outros';
  const nomeAf = afTipo === 'inss' ? 'Afastamento INSS' : 'Afastamento Outros';
  const inss = semVolta && v('p-status') === 'afastado';
  if (semVolta && v('p-status') !== 'afastado') {
    toast(nomeAf + ': marque a situacao como Afastado.', 'erro'); return;
  }
  if (inss && aFim) {
    toast(nomeAf + ' nao tem data de volta: deixe a data final em branco.', 'erro'); return;
  }
  // rodizio de folgas
  const rod = [0, 1].map(k => [...document.querySelectorAll('.p-rod' + k)]
    .filter(i => i.checked).map(i => Number(i.value)));
  const rodIni = v('p-rod-ini');
  let folgasRodizio = null;
  if (rod[0].length || rod[1].length) {
    if (!rodIni) { toast('Folgas em rodizio: informe o domingo em que comeca a semana 1.', 'erro'); return; }
    if (new Date(rodIni + 'T12:00:00Z').getUTCDay() !== 0) {
      toast('Folgas em rodizio: a data da semana 1 tem de ser um domingo.', 'erro'); return;
    }
    folgasRodizio = { inicio: rodIni, semanas: rod[1].length ? rod : [rod[0]] };
  }
  if (!inss && ((aIni && !aFim) || (!aIni && aFim))) {
    toast('O periodo de afastamento precisa das duas datas.', 'erro'); return;
  }
  if (aIni && aFim && aFim < aIni) {
    toast('A data final do afastamento e anterior a inicial.', 'erro'); return;
  }
  const desl = v('p-desl');
  if (v('p-status') === 'aviso' && !desl) {
    toast('Aviso previo: informe o ultimo dia trabalhado.', 'erro'); return;
  }
  if (aIni && !['ferias', 'afastado'].includes(v('p-status'))) {
    toast('Marque a situacao como De ferias ou Afastado para usar o periodo.', 'erro'); return;
  }
  const comAtestado = temAtestado() && !!document.getElementById('p-atest-ini');
  const atIni = comAtestado ? v('p-atest-ini') : '', atFim = comAtestado ? v('p-atest-fim') : '';
  if ((atIni && !atFim) || (!atIni && atFim)) {
    toast('O atestado precisa das duas datas: a do primeiro e a do ultimo dia.', 'erro'); return;
  }
  if (atIni && atFim && atFim < atIni) {
    toast('A data final do atestado e anterior a inicial.', 'erro'); return;
  }
  const comMud = temCargoAnterior() && !!document.getElementById('p-cargo-novo');
  const cNovo = comMud ? v('p-cargo-novo') : '', cDesde = comMud ? v('p-cargo-desde') : '';
  if ((cNovo && !cDesde) || (!cNovo && cDesde)) {
    toast('Mudanca de cargo: escolha o cargo novo e a data em que comeca.', 'erro'); return;
  }
  if (cNovo && cNovo === v('p-cargo')) {
    toast('O cargo novo e igual ao cargo de hoje.', 'erro'); return;
  }
  if (cNovo && !v('p-cargo')) {
    toast('Mudanca de cargo: escolha tambem o cargo de hoje (o de cima).', 'erro'); return;
  }
  let _avisoTurno = null;
  const dados = {
    nome,
    nome_completo: v('p-nome-completo') || null,
    funcao: v('p-funcao') || null,
    unidade_id: v('p-unidade') || unidadeAtual,
    cargo_id: cNovo || v('p-cargo') || null,
    tipo_contrato: contrato,
    status: v('p-status'),
    data_desligamento: ['aviso', 'desligado'].includes(v('p-status')) ? (desl || null) : null,
    tipo_escala: diar ? '5x2' : v('p-escala'),
    grupo_dias: v('p-grupo') || null,
    turno_padrao: v('p-turno') || null,
    telefone: v('p-telefone') || null,
    data_admissao: v('p-admissao') || null,
    ferias_inicio: v('p-afast-ini') || null,
    ferias_fim: v('p-afast-fim') || null,
    turno_fixo: v('p-fixo') || null,
    hora_limite: v('p-limite') || null,
    carrega_mesa: !!document.getElementById('p-carrega')?.checked,
    turnos_permitidos: (() => {
      const t = [...document.querySelectorAll('.p-turno-ok')].filter(i => i.checked).map(i => i.value);
      return t.length ? t : null;
    })(),
    dias_folga_permitidos: (() => {
      const d = [...document.querySelectorAll('.p-folga')].filter(i => i.checked).map(i => Number(i.value));
      return d.length ? d : null;
    })(),
    observacao: v('p-obs') || null,
    afastamento_tipo: afTipo || null,
    folga_emendada: v('p-emendada') || 'preferencia',
    grupo_festa: v('p-grupo-festa') || null,
    folgas_rodizio: folgasRodizio,
    cadastro_conferido: document.getElementById('p-conferido').checked,
    atualizado_em: new Date().toISOString(),
  };
  if (comContrato) {
    // deixou de ser temporario (foi efetivado): as datas saem
    dados.contrato_inicio = ctIni || null;
    dados.contrato_fim = ctFim || null;
  }
  if (comAtestado) {
    dados.atestado_inicio = atIni || null;
    dados.atestado_fim = atFim || null;
  }
  if (comMud) {
    const antes = id ? EQUIPE.find(x => x.id === id) : null;
    if (cNovo) {
      dados.cargo_anterior_id = v('p-cargo');
      dados.cargo_anterior_ate = Regras.maisDias(cDesde, -1);
    } else if (!(mudancaDeCargo(antes).passada && !apagarHistCargo)) {
      // sem mudanca marcada; historico de mudanca ja passada fica, salvo se apagado
      dados.cargo_anterior_id = null;
      dados.cargo_anterior_ate = null;
    }
  }

  const r = id
    ? await sb.from('rh_funcionarios').update(dados).eq('id', id).select().single()
    : await sb.from('rh_funcionarios').insert(dados).select().single();

  if (r.error) {
    toast(/duplicate key|ux_rh_func/i.test(r.error.message)
      ? 'Ja existe alguem com esse nome nesta unidade.'
      : 'Nao salvou: ' + r.error.message, 'erro');
    return;
  }
  const mudouP = id ? oQueMudou(EQUIPE.find(x => x.id === id), r.data) : '';
  if (!id || mudouP) {
    registrar(id ? 'Ficha alterada' : 'Pessoa cadastrada', nome + (mudouP ? ': ' + mudouP : ''),
      { versao: null, unidade: r.data.unidade_id });
  }
  if (id) EQUIPE = EQUIPE.map(f => f.id === id ? r.data : f);
  else EQUIPE.push(r.data);
  EQUIPE.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  fecharModal();
  pintar();
  toast(_avisoTurno
    ? `Salvo. Marquei tambem o turno ${_avisoTurno}, que e o padrao dela: sem ele,`
      + ' ela sairia do horario de sempre.'
    : 'Salvo.', 'ok');
}

async function excluirPessoa(id) {
  const f = EQUIPE.find(x => x.id === id);
  if (!f) return;
  if (!confirm(`Excluir ${f.nome} do cadastro?\n\nSe a pessoa saiu da empresa, o certo e mudar a situacao para "Desligado": assim a escala antiga dela continua guardada. Excluir apaga tudo.`)) return;
  if (!(await garantirSessao())) return;
  const { error } = await sb.from('rh_funcionarios').delete().eq('id', id);
  if (error) { toast('Nao excluiu: ' + error.message, 'erro'); return; }
  registrar('Pessoa excluida', f.nome, { versao: null, unidade: f.unidade_id });
  EQUIPE = EQUIPE.filter(x => x.id !== id);
  fecharModal();
  pintar();
  toast('Excluido.', 'ok');
}

// ════════════════════════════════════════════════════════════════
// CARGOS
// ════════════════════════════════════════════════════════════════
function setoresDaUnidade() { return SETORES.filter(s => s.unidade_id === unidadeAtual); }

// Setores abertos na sanfona da aba Setores.
let setoresAbertos = new Set();
function abrirFecharSetor(id) {
  if (setoresAbertos.has(id)) setoresAbertos.delete(id); else setoresAbertos.add(id);
  pintar();
}
function setorDe(id) { return SETORES.find(s => s.id === id); }

// As turmas (campo Grupo de dias) que aparecem na gente de um setor.
function gruposDoSetor(setorId) {
  const meus = new Set(CARGOS.filter(c => c.setor_id === setorId).map(c => c.id));
  const out = new Set();
  EQUIPE.forEach(f => {
    const g = String(f.grupo_dias || '').trim();
    if (g && meus.has(f.cargo_id)) out.add(g);
  });
  return [...out].sort();
}

// ════════════════════════════════════════════════════════════════
// SETORES (o agrupamento: Cozinha, Bar, Salao...)
// ════════════════════════════════════════════════════════════════
function telaSetores() {
  const setores = setoresDaUnidade();
  const cargos = cargosDaUnidade();
  const equipe = equipeDaUnidade().filter(f => f.status !== 'desligado' && f.tipo_contrato !== 'diarista' && !Regras.ehAfastINSS(f) && !contratoAcabou(f));

  const linha = (st) => {
    const cs = cargos.filter(c => c.setor_id === st.id);
    const prev = cs.reduce((a, c) => a + (c.pessoas_previstas || 0), 0);
    const tem = equipe.filter(f => cs.some(c => c.id === f.cargo_id)).length;
    const d = Math.max(0, prev - tem);
    const aberto = setoresAbertos.has(st.id);

    // Linha do setor: clicar abre e fecha os cargos de dentro.
    const cab = `<tr class="clicavel linha-setor" onclick="abrirFecharSetor('${st.id}')">
      <td><span class="seta ${aberto ? 'aberta' : ''}">&rsaquo;</span>
          <strong>${esc(st.nome)}</strong>${st.ativo ? '' : ' <span class="tag t-off">inativo</span>'}</td>
      <td>${cs.length ? `${cs.length} cargo${cs.length > 1 ? 's' : ''}` : '<span class="sub">nenhum cargo ainda</span>'}</td>
      <td class="num">${prev}</td>
      <td class="num">${tem}</td>
      <td class="num ${d ? 'falta' : ''}">${d || '—'}</td>
      <td style="text-align:right">${ehAdmin
        ? `<button class="btn-mini" onclick="event.stopPropagation(); abrirSetor('${st.id}')">Editar</button>`
        : ''}</td>
    </tr>`;

    if (!aberto) return cab;

    // Cargos de dentro, com o quantitativo de cada um.
    const dentro = cs.length
      ? cs.map(c => {
          const n = equipe.filter(f => f.cargo_id === c.id).length;
          const dc = Math.max(0, (c.pessoas_previstas || 0) - n);
          return `<tr class="sub-linha ${ehAdmin ? 'clicavel' : ''}"
                      ${ehAdmin ? `onclick="abrirCargo('${c.id}')"` : ''}>
            <td class="recuo">${esc(c.nome)}${c.ativo ? '' : ' <span class="tag t-off">inativo</span>'}</td>
            <td><span class="sub">${esc(c.tipo_escala || '')}</span></td>
            <td class="num">${c.pessoas_previstas ?? '—'}</td>
            <td class="num">${n}</td>
            <td class="num ${dc ? 'falta' : ''}">${dc || '—'}</td>
            <td style="text-align:right">${ehAdmin ? '&rsaquo;' : ''}</td>
          </tr>`;
        }).join('')
      : `<tr class="sub-linha"><td class="recuo sub" colspan="6">Nenhum cargo neste setor.
           Abra Editar e marque os cargos que entram aqui.</td></tr>`;

    return cab + dentro;
  };

  const soltos = cargos.filter(c => !c.setor_id || !setorDe(c.setor_id));

  return `
    <div class="linha-tit">
      <h2 class="disp">Setores</h2>
      ${ehAdmin ? '<button class="btn-pri" onclick="abrirSetor(null)">+ Novo setor</button>' : ''}
    </div>
    <div class="sub">O setor agrupa cargos: Cozinha junta a chefe, as cozinheiras, os auxiliares,
      o churrasqueiro e a louca. Serve para organizar a tela, sair uma folha de mural por setor e
      somar os relatorios. <strong>A cobertura minima continua no cargo</strong> — trocar um cargo
      de setor nao mexe em cobertura, escala nem historico.<br>Clique no setor para ver os cargos de dentro, um por um.</div>
    ${setores.length ? `
    <div class="tbox">
      <table>
        <thead><tr>
          <th>Setor</th><th>Cargos</th><th class="num">Previsto</th>
          <th class="num">Contratado</th><th class="num">Em diaria</th><th></th>
        </tr></thead>
        <tbody>${setores.map(linha).join('')}</tbody>
      </table>
    </div>` : '<div class="vazio">Nenhum setor nesta unidade ainda.</div>'}
    ${soltos.length ? `<div class="vazio" style="border-color:var(--av);background:var(--av-bg);text-align:left">
      <strong>${soltos.length} cargo(s) sem setor:</strong> ${soltos.map(c => esc(c.nome)).join(', ')}.
      Eles funcionam normalmente, mas ficam fora do agrupamento do mural. Abra cada um na aba Cargos
      e escolha o setor.</div>` : ''}
  `;
}

function abrirSetor(id) {
  if (!ehAdmin) return;
  const st = id ? setorDe(id) : null;
  const cargos = cargosDaUnidade();
  const meus = new Set(cargos.filter(c => c.setor_id === id).map(c => c.id));
  modal(st ? esc(st.nome) : 'Novo setor', `
    <div class="campos">
      <div class="campo largo"><label>Nome</label>
        <input id="st-nome" value="${esc(st?.nome || '')}" placeholder="ex.: Cozinha, Bar, Salao"></div>
      <div class="campo"><label>Ordem na tela</label>
        <input type="number" min="0" id="st-ordem" value="${st?.ordem ?? 99}"></div>
      <div class="campo"><label>Cor</label>
        <input type="color" id="st-cor" value="${esc(st?.cor || '#0e6b68')}"></div>
      <div class="campo largo">
        <label>Cargos deste setor</label>
        <div style="display:flex;flex-direction:column;gap:7px;padding-top:4px">
          ${cargos.map(c => {
            const outro = c.setor_id && c.setor_id !== id ? setorDe(c.setor_id) : null;
            return `<label class="check" style="font-size:15px">
              <input type="checkbox" class="st-cargo" value="${c.id}" ${meus.has(c.id) ? 'checked' : ''}>
              <span>${esc(c.nome)}${outro ? ` <span class="tag t-off">hoje em ${esc(outro.nome)}</span>` : ''}</span>
            </label>`;
          }).join('')}
        </div>
      </div>
      <div class="campo largo"><label class="check">
        <input type="checkbox" id="st-ativo" ${st?.ativo !== false ? 'checked' : ''}><span>Setor ativo</span></label></div>

      <div class="campo"><label>Maximo de dias seguidos de trabalho</label>
        <input type="number" min="1" max="6" id="st-seguidos"
          value="${st?.max_dias_seguidos ?? ''}" placeholder="6">
        <small class="dica">Em branco vale o da casa, que e 6. Conta tambem os dias
          que vem do mes anterior, entao a virada de mes nao escapa.</small></div>

      <div class="campo largo" style="border-top:1px solid var(--bd);padding-top:12px;margin-top:4px">
        <label class="check">
          <input type="checkbox" id="st-turma-fechada" ${st?.turma_fechada ? 'checked' : ''}>
          <span>Turma fechada: o grupo de dias trabalha e folga sempre junto</span></label>
        <small class="dica">Sem isto, o grupo de dias (Almoco, Jantar) e so uma
          preferencia: quando falta gente para a cobertura, o gerador desmancha a
          turma e cada um folga num dia. Marcando, o dia passa a valer para o grupo
          inteiro e a turma nunca se divide &mdash; o que faltar vira diaria.
          Nesses dias o grupo cobre os dois horarios, porque ele esta sozinho na
          casa. Desmarque quando quiser voltar atras: nada mais muda.</small>
      </div>

      <div class="campo largo" style="border-top:1px solid var(--bd);padding-top:12px;margin-top:4px">
        <label class="check">
          <input type="checkbox" id="st-rodizio-turno" ${st?.rodizio_turno ? 'checked' : ''}>
          <span>Rodizio da hora de entrada: o horario e do dia, nao da pessoa</span></label>
        <small class="dica">Marcando, o gerador escolhe dia a dia quem entra mais cedo
          e quem entra mais tarde, e o <strong>Turno de sempre</strong> da ficha deixa
          de valer para quem e deste setor (fica gravado e volta a valer se voce
          desmarcar). A casa continua pedindo gente em cada horario todo dia &mdash;
          isso e cobertura, nao muda. Serve onde o horario de entrada nao e da pessoa:
          sem o rodizio, quem esta no horario com menos gente fica preso no teto de
          dias toda semana e trabalha bem mais que os outros no fim do mes.</small>
      </div>

      <div class="campo largo" style="border-top:1px solid var(--bd);padding-top:12px;margin-top:4px">
        <label>Carga pesada: quantos que carregam mesa cada horario de entrada
          precisa ter</label>
        <div style="display:flex;gap:16px;align-items:flex-end;flex-wrap:wrap">
          <div style="max-width:110px">
            <input type="number" min="0" id="st-carrega-min"
              value="${st?.carrega_minimo ?? ''}" placeholder="-">
          </div>
          <div>
            <div class="sub" style="margin-bottom:4px">Em quais horarios de entrada</div>
            <div style="display:flex;flex-wrap:wrap;gap:12px">
              ${TURNOS.filter(t => t.unidade_id === unidadeAtual && t.trabalha)
                .sort((a, b) => String(a.hora_inicio).localeCompare(String(b.hora_inicio)))
                .map(t => `<label class="check" style="margin:0">
                  <input type="checkbox" class="st-carrega-t" value="${esc(t.codigo)}"
                    ${(st?.carrega_turnos || []).indexOf(t.codigo) >= 0 ? 'checked' : ''}>
                  <span>${esc(t.codigo)} &middot; ${esc(t.nome)}</span></label>`).join('')}
            </div>
          </div>
        </div>
        <small class="dica">Em branco, nao se cobra. Com numero, e quantas pessoas
          <strong>marcadas na ficha como "pode carregar mesa"</strong>
          <strong>cada um</strong> dos horarios escolhidos precisa ter, todo dia,
          <strong>somando todos os cargos do setor</strong>.
          No Salao: 2 na Turma A <strong>e</strong> 2 na Turma B, contando garcons e
          cumins juntos &mdash; as mesas sao levantadas na abertura e arrumadas no
          fechamento, entao nao serve ter os quatro em uma turma so. E minimo: pode
          ter mais. Por cargo nao caberia, porque de segunda a quinta sao 4 garcons
          com 2 na Turma B.
          Nao vira diaria, porque diarista nao resolve carga pesada: o sistema avisa
          o dia e a turma e voce decide. Em dia de turno unico as duas exigencias
          somam (2 + 2 = 4 no turno). No dia que fecha cedo, setor que rodizia a hora
          de entrada continua com as duas turmas.</small>
      </div>

      <div class="campo largo" style="border-top:1px solid var(--bd);padding-top:12px;margin-top:4px">
        <label>Rodizio da 12x36 (so para setor que trabalha dia sim, dia nao)</label>
        <small class="dica">Numa 12x36 as turmas se revezam: uma trabalha, a outra
          folga, e no dia seguinte troca. Diga aqui em que dia o rodizio comeca e
          qual turma trabalha nesse dia &mdash; o resto o sistema calcula sozinho,
          de uma escala para a outra, sem repetir turma na emenda.
          Deixe em branco se este setor nao reveza.</small>
      </div>
      <div class="campo"><label>Primeiro dia do rodizio</label>
        <input type="date" id="st-rev-ini" value="${esc(String(st?.rev_inicio || '').slice(0, 10))}"></div>
      <div class="campo"><label>Turma que trabalha nesse dia</label>
        <input id="st-rev-grupo" list="lista-grupos-setor" value="${esc(st?.rev_grupo || '')}"
               placeholder="ex.: Almoco">
        <datalist id="lista-grupos-setor">
          ${gruposDoSetor(id).map(g => `<option value="${esc(g)}">`).join('')}
        </datalist></div>
    </div>
  `, `
    ${st ? `<button class="btn-mini btn-perigo" onclick="excluirSetor('${st.id}')">Excluir</button>` : '<span></span>'}
    <div style="display:flex;gap:10px">
      <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" onclick="salvarSetor(${st ? `'${st.id}'` : 'null'})">Salvar</button>
    </div>
  `);
}

async function salvarSetor(id) {
  if (!(await garantirSessao())) return;
  const nome = document.getElementById('st-nome').value.trim();
  if (!nome) { toast('Informe o nome do setor.', 'erro'); return; }
  const dados = {
    unidade_id: unidadeAtual,
    nome,
    ordem: Number(document.getElementById('st-ordem').value || 99),
    cor: document.getElementById('st-cor').value,
    ativo: document.getElementById('st-ativo').checked,
    rev_inicio: document.getElementById('st-rev-ini')?.value || null,
    rev_grupo: (document.getElementById('st-rev-grupo')?.value || '').trim() || null,
    turma_fechada: !!document.getElementById('st-turma-fechada')?.checked,
    rodizio_turno: !!document.getElementById('st-rodizio-turno')?.checked,
    carrega_minimo: (() => {
      const v = (document.getElementById('st-carrega-min')?.value || '').trim();
      return v === '' ? null : Math.max(0, Number(v) || 0);
    })(),
    carrega_turnos: (() => {
      const l = [...document.querySelectorAll('.st-carrega-t')]
        .filter(x => x.checked).map(x => x.value);
      return l.length ? l : null;
    })(),
    max_dias_seguidos: (() => {
      const v = String(document.getElementById('st-seguidos')?.value || '').trim();
      return v === '' ? null : Math.max(1, Number(v) || 0);
    })(),
  };
  if ((dados.rev_inicio && !dados.rev_grupo) || (!dados.rev_inicio && dados.rev_grupo)) {
    toast('No rodizio da 12x36, preencha os dois campos: o primeiro dia e a turma '
        + 'que trabalha nele. Ou deixe os dois em branco.', 'erro');
    return;
  }
  const r = id
    ? await sb.from('escala_setores').update(dados).eq('id', id).select().single()
    : await sb.from('escala_setores').insert(dados).select().single();
  if (r.error) {
    toast(/duplicate key/i.test(r.error.message) ? 'Ja existe um setor com esse nome.' : 'Nao salvou: ' + r.error.message, 'erro');
    return;
  }
  const novoId = r.data.id;
  const setorAntes = id ? SETORES.find(x => x.id === id) : null;
  if (id) SETORES = SETORES.map(x => x.id === id ? r.data : x);
  else SETORES.push(r.data);
  SETORES.sort((a, b) => (a.ordem || 0) - (b.ordem || 0));

  // Liga e desliga os cargos marcados
  const marcados = new Set([...document.querySelectorAll('.st-cargo')].filter(i => i.checked).map(i => i.value));
  const entra = cargosDaUnidade().filter(c => marcados.has(c.id) && c.setor_id !== novoId).map(c => c.id);
  const sai = cargosDaUnidade().filter(c => !marcados.has(c.id) && c.setor_id === novoId).map(c => c.id);
  for (const [ids, valor] of [[entra, novoId], [sai, null]]) {
    if (!ids.length) continue;
    const { error } = await sb.from('escala_cargos').update({ setor_id: valor }).in('id', ids);
    if (error) { toast('Setor salvo, mas os cargos nao: ' + error.message, 'erro'); return; }
    CARGOS = CARGOS.map(c => ids.includes(c.id) ? { ...c, setor_id: valor } : c);
  }
  registrarCadastro('Setor', setorAntes, r.data, [
    entra.length ? 'entrou o cargo ' + entra.map(nomeDoId).join(', ') : '',
    sai.length ? 'saiu o cargo ' + sai.map(nomeDoId).join(', ') : '',
  ].filter(Boolean).join('; '));
  fecharModal(); pintar(); toast('Salvo.', 'ok');
}

async function excluirSetor(id) {
  const st = setorDe(id);
  if (!st) return;
  const cs = cargosDaUnidade().filter(c => c.setor_id === id);
  const aviso = cs.length
    ? `\n\nOs ${cs.length} cargo(s) dele (${cs.map(c => c.nome).join(', ')}) ficam sem setor. Nada se perde: continuam na escala, so saem do agrupamento.`
    : '';
  if (!confirm(`Excluir o setor ${st.nome}?${aviso}`)) return;
  if (!(await garantirSessao())) return;
  if (cs.length) {
    const { error } = await sb.from('escala_cargos').update({ setor_id: null }).in('id', cs.map(c => c.id));
    if (error) { toast('Nao excluiu: ' + error.message, 'erro'); return; }
    CARGOS = CARGOS.map(c => c.setor_id === id ? { ...c, setor_id: null } : c);
  }
  const { error } = await sb.from('escala_setores').delete().eq('id', id);
  if (error) { toast('Nao excluiu: ' + error.message, 'erro'); return; }
  registrar('Setor excluido', st.nome, { versao: null });
  SETORES = SETORES.filter(x => x.id !== id);
  fecharModal(); pintar(); toast('Excluido.', 'ok');
}


// Cargo sem nenhuma exigencia de cobertura e um buraco silencioso: o gerador
// nao tem alvo, nao escala ninguem para ele e nao reclama. Por isso o aviso.
function semCobertura(cargoId) {
  return !COBERTURA.some(c => c.cargo_id === cargoId);
}

function telaCargos() {
  const cargos = cargosDaUnidade();
  const setores = setoresDaUnidade();
  const conta = (cid) => equipeDaUnidade()
    .filter(f => f.cargo_id === cid && f.status !== 'desligado' && f.tipo_contrato !== 'diarista' && !Regras.ehAfastINSS(f) && !contratoAcabou(f)).length;

  // Agrupa por setor, com os sem setor no fim.
  const grupos = setores.map(st => ({ setor: st, cargos: cargos.filter(c => c.setor_id === st.id) }))
    .filter(g => g.cargos.length)
    .concat((() => {
      const soltos = cargos.filter(c => !c.setor_id || !setorDe(c.setor_id));
      return soltos.length ? [{ setor: null, cargos: soltos }] : [];
    })());

  const linha = (c) => {
    const n = conta(c.id);
    const d = Math.max(0, (c.pessoas_previstas || 0) - n);
    const sc = semCobertura(c.id)
      ? ' <span class="tag t-av" title="o gerador nao escala ninguem para este cargo enquanto nao houver exigencia">sem cobertura</span>' : '';
    return `<tr class="${ehAdmin ? 'clicavel' : ''}" ${ehAdmin ? `onclick="abrirCargo('${c.id}')"` : ''}>
      <td><strong>${esc(c.nome)}</strong>${c.ativo ? '' : ' <span class="tag t-off">inativo</span>'}${sc}</td>
      <td>${esc(c.tipo_escala)}</td>
      <td class="num">${c.pessoas_previstas ?? '—'}</td>
      <td class="num">${n}</td>
      <td class="num ${d ? 'falta' : ''}">${d || '—'}</td>
      <td style="text-align:right">${ehAdmin ? '&rsaquo;' : ''}</td>
    </tr>`;
  };

  const sem = cargos.filter(c => c.ativo !== false && semCobertura(c.id));

  return `
    <div class="linha-tit">
      <h2 class="disp">Cargos</h2>
      ${ehAdmin ? '<button class="btn-pri" onclick="abrirCargo(null)">+ Novo cargo</button>' : ''}
    </div>
    ${sem.length ? `<div class="vazio aviso">
      <strong>${sem.length} cargo(s) sem cobertura:</strong> ${sem.map(c => esc(c.nome)).join(', ')}.
      Sem nenhuma exigencia, o gerador nao tem alvo: nao escala ninguem para esse cargo
      e <strong>nao aponta falta</strong>. Sao ${sem.reduce((a, c) => a + (c.pessoas_previstas || 0), 0)}
      posto(s) que ficariam de fora da escala.
      ${ehAdmin ? 'Va em <strong>Cadastro &rsaquo; Gente por dia</strong> e crie a exigencia.' : ''}</div>` : ''}
    <div class="sub">A cobertura minima e sempre por cargo: "1 churrasqueiro no almoco" e exigencia
      de cargo, uma cozinheira nao substitui. O setor so agrupa. O quadro previsto e o numero do
      acordo; a diferenca para o contratado e o que a escala cobre com diaria.</div>
    ${grupos.map(g => `
      <div class="linha-tit" style="margin-top:4px">
        <h2 class="disp" style="font-size:18px">${g.setor ? esc(g.setor.nome) : 'Sem setor'}</h2>
        <span class="sub">${g.cargos.reduce((a, c) => a + (c.pessoas_previstas || 0), 0)} pessoas previstas</span>
      </div>
      <div class="tbox">
        <table class="t-fixa">
          <colgroup><col><col style="width:130px"><col style="width:110px">
            <col style="width:130px"><col style="width:110px"><col style="width:48px"></colgroup>
          <thead><tr>
            <th>Cargo</th><th>Escala</th><th class="num">Previsto</th>
            <th class="num">Contratado</th><th class="num">Em diaria</th><th></th>
          </tr></thead>
          <tbody>${g.cargos.map(linha).join('')}</tbody>
        </table>
      </div>`).join('')}
    ${ehAdmin ? '' : '<div class="sub">So administrador altera os cargos.</div>'}
  `;
}

function abrirCargo(id) {
  if (!ehAdmin) return;
  const c = id ? cargoDe(id) : null;
  const setores = setoresDaUnidade();
  modal(c ? esc(c.nome) : 'Novo cargo', `
    <div class="campos">
      <div class="campo largo"><label>Nome</label><input id="s-nome" value="${esc(c?.nome || '')}"></div>
      <div class="campo"><label>Setor</label>
        <select id="s-setor">
          <option value="">— sem setor —</option>
          ${setores.map(st => `<option value="${st.id}" ${c?.setor_id === st.id ? 'selected' : ''}>${esc(st.nome)}</option>`).join('')}
        </select>
      </div>
      <div class="campo"><label>Escala</label>
        <select id="s-escala">
          <option value="5x2" ${(c?.tipo_escala || '5x2') === '5x2' ? 'selected' : ''}>5x2 &mdash; 5 dias, 2 folgas</option>
          <option value="4x3" ${c?.tipo_escala === '4x3' ? 'selected' : ''}>4x3 &mdash; 4 dias, 3 folgas</option>
          <option value="ate4" ${c?.tipo_escala === 'ate4' ? 'selected' : ''}>Ate 4 dias &mdash; no maximo 4 dias, com folga extra</option>
          <option value="12x36" ${c?.tipo_escala === '12x36' ? 'selected' : ''}>12x36 &mdash; trabalha um dia, folga o seguinte</option>
        </select>
        <small class="dica">Vale para todo mundo deste cargo, inclusive quem for
          contratado depois. Na 12x36 o dia de cada um vem da turma dele (o campo
          Grupo de dias) e do rodizio do setor.</small>
      </div>
      <div class="campo"><label>Quadro previsto</label>
        <input type="number" min="0" id="s-previsto" value="${c?.pessoas_previstas ?? ''}"></div>
      <div class="campo"><label>Ordem na tela</label>
        <input type="number" min="0" id="s-ordem" value="${c?.ordem ?? 99}"></div>
      <div class="campo largo"><label>Quanto doi faltar alguem aqui</label>
        <select id="s-peso">
          ${[[1, 'Normal - uma diaria resolve'],
             [3, 'Alta - o posto pede gente de confianca'],
             [6, 'Critica - nao pode ficar sem responsavel']].map(([v, t]) =>
            `<option value="${v}" ${(Number(c?.peso_diaria) || 1) === v ? 'selected' : ''}>${t}</option>`).join('')}
        </select>
        <span class="sub2">Quando o gerador tem de escolher qual posto fica descoberto, ele
          deixa o buraco no cargo que doi menos. Em <strong>Normal</strong> todos empatam, e
          ai ele decide pelo que der menos trabalho - foi assim que a supervisao ficava sem
          ninguem enquanto a recepcao ficava cheia. Suba so nos postos que de fato respondem
          pela casa: se tudo for critico, nada e.</span></div>
      ${temValorDiaria() ? `<div class="campo"><label>Valor da diaria (R$)</label>
        <input type="number" min="0" step="0.01" id="s-valor" inputmode="decimal"
          value="${c?.valor_diaria ?? ''}" placeholder="ex.: 100">
        <span class="sub2">Quanto se paga ao diarista que cobre este cargo por um dia.
          Entra na impressao "Quem trabalha" e em "Diarias a chamar". Em branco: a
          diaria aparece sem valor.</span></div>` : ''}
      <div class="campo largo"><label class="check">
        <input type="checkbox" id="s-ativo" ${c?.ativo !== false ? 'checked' : ''}><span>Cargo ativo</span></label></div>
      <div class="campo largo"><label class="check">
        <input type="checkbox" id="s-cobre" ${c?.pode_cobrir !== false ? 'checked' : ''}>
        <span>Pode cobrir outro cargo</span></label>
        <span class="sub2">Desmarcado, a pessoa deste cargo nao aparece na tela "Quem cobre quem".
          E o caso do garcom, que ganha comissao sobre as proprias vendas.</span></div>
    </div>
  `, `
    ${c ? `<button class="btn-mini btn-perigo" onclick="excluirCargo('${c.id}')">Excluir</button>` : '<span></span>'}
    <div style="display:flex;gap:10px">
      <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" onclick="salvarCargo(${c ? `'${c.id}'` : 'null'})">Salvar</button>
    </div>
  `);
}

// O campo "Valor da diaria" so aparece depois que o SQL criou a coluna:
// antes disso salvar com ele daria erro.
function temValorDiaria() {
  return (CARGOS || []).some(c => c && Object.prototype.hasOwnProperty.call(c, 'valor_diaria'));
}

// R$ 1.234,50
function reais(v) {
  return 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

async function excluirCargo(id) {
  const c = cargoDe(id);
  if (!c) return;
  const gente = EQUIPE.filter(f => f.cargo_id === id);
  if (gente.length) {
    toast(`Nao da para excluir ${c.nome}: ${gente.length} pessoa(s) ainda estao nele. `
        + 'Mude essas pessoas de cargo antes, ou desmarque "Cargo ativo" para tirar da escala sem apagar.', 'erro');
    return;
  }
  if (!confirm(`Excluir o cargo ${c.nome}?\n\nA cobertura minima dele tambem vai embora.`)) return;
  if (!(await garantirSessao())) return;
  const { error } = await sb.from('escala_cargos').delete().eq('id', id);
  if (error) { toast('Nao excluiu: ' + error.message, 'erro'); return; }
  registrar('Cargo excluido', c.nome, { versao: null });
  CARGOS = CARGOS.filter(x => x.id !== id);
  COBERTURA = COBERTURA.filter(c => c.cargo_id !== id);
  fecharModal(); pintar(); toast('Excluido.', 'ok');
}

async function salvarCargo(id) {
  if (!(await garantirSessao())) return;
  const nome = document.getElementById('s-nome').value.trim();
  if (!nome) { toast('Informe o nome do cargo.', 'erro'); return; }
  const prev = document.getElementById('s-previsto').value;
  const dados = {
    unidade_id: unidadeAtual,
    nome,
    setor_id: document.getElementById('s-setor').value || null,
    tipo_escala: document.getElementById('s-escala').value,
    pessoas_previstas: prev === '' ? null : Number(prev),
    ordem: Number(document.getElementById('s-ordem').value || 99),
    peso_diaria: Number(document.getElementById('s-peso').value || 1),
    ativo: document.getElementById('s-ativo').checked,
    pode_cobrir: document.getElementById('s-cobre').checked,
  };
  // so manda o valor se o campo ja existe no banco (SQL_ESCALA_VALOR_DIARIA)
  const vEl = document.getElementById('s-valor');
  if (vEl) {
    const v = String(vEl.value || '').replace(',', '.').trim();
    if (v !== '' && !(Number(v) >= 0)) { toast('Valor da diaria invalido.', 'erro'); return; }
    dados.valor_diaria = v === '' ? null : Math.round(Number(v) * 100) / 100;
  }
  const r = id
    ? await sb.from('escala_cargos').update(dados).eq('id', id).select().single()
    : await sb.from('escala_cargos').insert(dados).select().single();
  if (r.error) { toast('Nao salvou: ' + r.error.message, 'erro'); return; }
  registrarCadastro('Cargo', id ? cargoDe(id) : null, r.data);
  if (id) CARGOS = CARGOS.map(s => s.id === id ? r.data : s);
  else CARGOS.push(r.data);
  CARGOS.sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
  fecharModal(); pintar(); toast('Salvo.', 'ok');
}

// ════════════════════════════════════════════════════════════════
// TURNOS
// ════════════════════════════════════════════════════════════════
function telaTurnos() {
  const ts = TURNOS.filter(t => t.unidade_id === unidadeAtual);
  const trab = ts.filter(t => t.trabalha), naoTrab = ts.filter(t => !t.trabalha);
  const linha = (t) => `<tr class="${ehAdmin ? 'clicavel' : ''}" ${ehAdmin ? `onclick="abrirTurno('${t.id}')"` : ''}>
      <td><span class="cod" style="background:${esc(t.cor)}">${esc(t.codigo)}</span></td>
      <td><strong>${esc(t.nome)}</strong>${t.outra_unidade_id
        ? `<span class="sub2">trabalhando em ${esc(nomeUnidade(t.outra_unidade_id))}</span>` : ''}</td>
      <td>${t.trabalha ? `${hhmm(t.hora_inicio)} as ${hhmm(t.hora_fim)}` : '—'}</td>
      <td>${t.intervalo_min ? t.intervalo_min + ' min' : '—'}</td>
      <td>${t.trabalha ? jornada(t) : '—'}</td>
      <td>${esc(t.tipo_escala || '')}</td>
      <td style="text-align:right">${ehAdmin ? '&rsaquo;' : ''}</td>
    </tr>`;

  return `
    <div class="linha-tit"><h2 class="disp">Turnos</h2>
      ${ehAdmin ? '<button class="btn-pri" onclick="abrirTurno(null)">+ Novo turno</button>' : ''}</div>
    <div class="sub">Os horarios valem para toda a escala. Mudar aqui muda o mural, o PDF e as contas de descanso entre jornadas.</div>
    <div class="tbox">
      <table>
        <thead><tr><th>Codigo</th><th>Turno</th><th>Horario</th><th>Intervalo</th><th>Jornada</th><th>Escala</th><th></th></tr></thead>
        <tbody>${trab.map(linha).join('')}</tbody>
      </table>
    </div>
    <div class="linha-tit"><h2 class="disp">Codigos de ausencia</h2></div>
    <div class="tbox">
      <table>
        <thead><tr><th>Codigo</th><th>Significa</th><th>Horario</th><th>Intervalo</th><th>Jornada</th><th>Escala</th><th></th></tr></thead>
        <tbody>${naoTrab.map(linha).join('')}</tbody>
      </table>
    </div>
    ${avisoNoturno(trab)}
  `;
}

// Horas de jornada = tempo entre entrada e saida, menos o intervalo.
function jornada(t) {
  if (!t.hora_inicio || !t.hora_fim) return '—';
  const [hi, mi] = hhmm(t.hora_inicio).split(':').map(Number);
  const [hf, mf] = hhmm(t.hora_fim).split(':').map(Number);
  let min = (hf * 60 + mf) - (hi * 60 + mi);
  if (min <= 0) min += 24 * 60;              // vira o dia
  min -= (t.intervalo_min || 0);
  return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
}

// Hora noturna: das 22h as 05h a hora vale 52min30s. Dois turnos pegam esse
// pedaco hoje. Fica como aviso ate o contador confirmar.
function avisoNoturno(turnos) {
  const pega22 = turnos.filter(t => {
    const f = hhmm(t.hora_fim);
    return f === '00:00' || (f > '22:00' && f < '24:00');
  });
  if (!pega22.length) return '';
  return `<div class="vazio" style="border-color:var(--av);background:var(--av-bg);text-align:left">
    <strong>Hora noturna.</strong> ${pega22.map(t => esc(t.codigo)).join(' e ')}
    ${pega22.length > 1 ? 'terminam' : 'termina'} dentro da janela noturna (22h as 05h), onde a hora de
    relogio vale 52min30s de jornada. Duas horas de relogio ali viram 2h17 de jornada, e os 17 minutos
    sao hora extra todo dia. Confirme com o contador antes de fechar os horarios.
  </div>`;
}

function abrirTurno(id) {
  if (!ehAdmin) return;
  const t = id ? TURNOS.find(x => x.id === id) : null;
  const trab = t ? t.trabalha : true;
  modal(t ? `${esc(t.codigo)} — ${esc(t.nome)}` : 'Novo turno', `
    <div class="campos">
      ${t ? '' : `<div class="campo"><label>Codigo</label>
        <input id="t-codigo" maxlength="4" placeholder="ex.: IB" style="text-transform:uppercase"></div>`}
      <div class="campo ${t ? 'largo' : ''}"><label>Nome</label><input id="t-nome" value="${esc(t?.nome || '')}"></div>
      <div class="campo largo"><label>O que e este codigo</label>
        <select id="t-trabalha" onchange="document.getElementById('t-horas').style.display = this.value === '1' ? '' : 'none'">
          <option value="1" ${trab ? 'selected' : ''}>Turno de trabalho (tem hora de entrada e saida)</option>
          <option value="0" ${trab ? '' : 'selected'}>Folga ou ausencia (nao trabalha nesse dia)</option>
        </select></div>
      <div id="t-horas" class="campos" style="display:${trab ? '' : 'none'}">
      <div class="campo"><label>Entrada</label><input type="time" id="t-ini" value="${hhmm(t?.hora_inicio)}"></div>
      <div class="campo"><label>Saida</label><input type="time" id="t-fim" value="${hhmm(t?.hora_fim)}"></div>
      <div class="campo"><label>Intervalo (minutos)</label>
        <input type="number" min="0" step="6" id="t-int" value="${t?.intervalo_min ?? 60}"></div>
      <div class="campo"><label>Escala</label>
        <select id="t-escala">
          <option value="" ${!t?.tipo_escala ? 'selected' : ''}>qualquer escala</option>
          <option value="5x2" ${t?.tipo_escala === '5x2' ? 'selected' : ''}>so 5x2</option>
          <option value="4x3" ${t?.tipo_escala === '4x3' ? 'selected' : ''}>so 4x3</option>
          <option value="12x36" ${t?.tipo_escala === '12x36' ? 'selected' : ''}>so 12x36</option>
        </select>
        <small class="dica">"Qualquer escala" deixa o turno servir tanto para
          4x3 quanto para 12x36 - e o caso dos turnos A e B do Salao, que
          continuam os mesmos 12h nos dois jeitos.</small></div>
      </div>
      <div class="campo largo"><label>Trabalho em outra unidade</label>
        <select id="t-fora">
          <option value="">Nao - e turno desta unidade</option>
          ${UNIDADES.filter(u => u.id !== unidadeAtual && APELIDO_UNIDADE[u.id]).map(u => `<option value="${u.id}"
            ${t?.outra_unidade_id === u.id ? 'selected' : ''}>Sim - trabalhando em ${esc(nomeUnidade(u.id))}</option>`).join('')}
        </select>
        <small class="dica">Codigo usado na cobertura entre unidades (ex.: a Iana do Centro
          cobrindo a folga da Zuleide no Parque 10). Conta como dia trabalhado da pessoa,
          mas nao cobre nenhum posto desta unidade. O sistema cria esse codigo sozinho
          quando voce lanca a cobertura em "Quem cobre quem".</small></div>
      <div class="campo"><label>Cor na grade</label><input type="color" id="t-cor" value="${esc(t?.cor || '#0e6b68')}"></div>
      <div class="campo largo"><label class="check">
        <input type="checkbox" id="t-ativo" ${t?.ativo !== false ? 'checked' : ''}><span>Turno em uso</span></label></div>
    </div>
  `, `
    ${t ? `<button class="btn-mini btn-perigo" onclick="excluirTurno('${t.id}')">Excluir</button>` : '<span></span>'}
    <div style="display:flex;gap:10px">
      <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" onclick="salvarTurno(${t ? `'${t.id}'` : 'null'})">Salvar</button>
    </div>
  `);
}

// Quem esta usando este turno: so deixa excluir se nao houver ninguem nem
// cobertura apontando para ele.
function usosDoTurno(cod) {
  const pessoas = EQUIPE.filter(f => f.turno_padrao === cod || f.turno_fixo === cod);
  const cobs = COBERTURA.filter(c => (c.turnos || []).includes(cod));
  return { pessoas, cobs };
}

async function excluirTurno(id) {
  const t = TURNOS.find(x => x.id === id);
  if (!t) return;
  const { pessoas, cobs } = usosDoTurno(t.codigo);
  if (pessoas.length || cobs.length) {
    const partes = [];
    if (pessoas.length) partes.push(`${pessoas.length} pessoa(s): ${pessoas.slice(0, 5).map(p => p.nome).join(', ')}${pessoas.length > 5 ? '...' : ''}`);
    if (cobs.length) {
      const cs = [...new Set(cobs.map(c => cargoDe(c.cargo_id)?.nome))].filter(Boolean);
      partes.push(`a cobertura de ${cs.join(', ')}`);
    }
    toast(`Nao da para excluir ${t.codigo}: ainda esta em uso por ${partes.join(' e ')}.`, 'erro');
    return;
  }
  if (!confirm(`Excluir o turno ${t.codigo} — ${t.nome}?`)) return;
  if (!(await garantirSessao())) return;
  const { error } = await sb.from('escala_turnos').delete().eq('id', id);
  if (error) { toast('Nao excluiu: ' + error.message, 'erro'); return; }
  registrar('Turno excluido', t.codigo + ' ' + (t.nome || ''), { versao: null });
  TURNOS = TURNOS.filter(x => x.id !== id);
  fecharModal(); pintar(); toast('Excluido.', 'ok');
}

async function salvarTurno(id) {
  if (!(await garantirSessao())) return;
  const t = id ? TURNOS.find(x => x.id === id) : null;
  const nome = document.getElementById('t-nome').value.trim();
  if (!nome) { toast('De um nome ao turno.', 'erro'); return; }
  const dados = {
    nome,
    cor: document.getElementById('t-cor').value,
    ativo: document.getElementById('t-ativo').checked,
  };
  const trab = document.getElementById('t-trabalha').value === '1';
  dados.trabalha = trab;
  if (trab) {
    dados.hora_inicio = document.getElementById('t-ini').value || null;
    dados.hora_fim = document.getElementById('t-fim').value || null;
    dados.intervalo_min = Number(document.getElementById('t-int').value || 0);
    dados.tipo_escala = document.getElementById('t-escala')?.value || null;
    dados.outra_unidade_id = document.getElementById('t-fora')?.value || null;
  } else {
    // codigo de ausencia nao tem horario: limpa o que tiver sobrado
    dados.hora_inicio = null; dados.hora_fim = null;
    dados.intervalo_min = null; dados.tipo_escala = null;
    dados.outra_unidade_id = null;
  }
  // virar um codigo que ja esta em uso de trabalho para folga (ou o
  // contrario) muda a escala inteira de quem usa: pede confirmacao
  if (t && t.trabalha !== trab) {
    const { pessoas, cobs } = usosDoTurno(t.codigo);
    if (pessoas.length || cobs.length) {
      const o = trab ? 'folga/ausencia para turno de trabalho' : 'turno de trabalho para folga/ausencia';
      if (!confirm(`O codigo ${t.codigo} esta em uso por ${pessoas.length} pessoa(s)`
        + ` e ${cobs.length} cobertura(s). Mudar de ${o} muda a escala de todo mundo que usa. Continuar?`)) return;
    }
  }
  if (!t) {
    const cod = document.getElementById('t-codigo').value.trim().toUpperCase();
    if (!cod) { toast('De um codigo ao turno.', 'erro'); return; }
    if (TURNOS.some(x => x.unidade_id === unidadeAtual && x.codigo === cod)) {
      toast(`Ja existe o turno ${cod} nesta unidade.`, 'erro'); return;
    }
    Object.assign(dados, { unidade_id: unidadeAtual, codigo: cod,
                           ordem: Math.max(0, ...TURNOS.map(x => x.ordem || 0)) + 1 });
  }
  const r = t
    ? await sb.from('escala_turnos').update(dados).eq('id', id).select().single()
    : await sb.from('escala_turnos').insert(dados).select().single();
  if (r.error) { toast('Nao salvou: ' + r.error.message, 'erro'); return; }
  registrarCadastro('Turno', t || null, r.data);
  if (t) TURNOS = TURNOS.map(x => x.id === id ? r.data : x);
  else TURNOS.push(r.data);
  TURNOS.sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
  fecharModal(); pintar(); toast('Salvo.', 'ok');
}

// ════════════════════════════════════════════════════════════════
// COBERTURA MINIMA
// ════════════════════════════════════════════════════════════════
// ---- data de inicio da cobertura (21/12/2026) ----
// Cada linha tem `valido_de`; as do mesmo cargo com a mesma data formam
// um jogo. No dia vale o jogo de data mais recente que ja comecou (ver
// Regras.coberturaVale). '2000-01-01' = desde o inicio.
const VIG_BASE = '2000-01-01';
let vigCob = {};                          // cargo_id -> jogo que a tela mostra
function temVigencia() {
  return (COBERTURA || []).some(c => c && Object.prototype.hasOwnProperty.call(c, 'valido_de'));
}
function jogosDoCargo(cid) {
  return [...new Set(COBERTURA.filter(c => c.cargo_id === cid).map(c => c.valido_de || VIG_BASE))].sort();
}
function jogoEmVigor(cid, iso) {
  const js = jogosDoCargo(cid);
  let ef = js[0];
  js.forEach(v => { if (v <= iso) ef = v; });
  return ef;
}
function jogoVisto(cid) {
  if (!temVigencia()) return null;
  const js = jogosDoCargo(cid);
  if (vigCob[cid] && js.includes(vigCob[cid])) return vigCob[cid];
  return jogoEmVigor(cid, new Date().toLocaleDateString('en-CA'));
}
function nomeJogo(v) { return !v || v <= VIG_BASE ? 'desde o inicio' : 'a partir de ' + dataBR(v); }
function doJogo(c, v) { return v === null || (c.valido_de || VIG_BASE) === v; }

function barraVigencia(cid) {
  if (!temVigencia()) return '';
  const js = jogosDoCargo(cid);
  if (js.length < 2 && !ehAdmin) return '';
  const visto = jogoVisto(cid);
  const hoje = jogoEmVigor(cid, new Date().toLocaleDateString('en-CA'));
  return `<div class="sub" style="margin:4px 0 8px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">
    ${js.length > 1 ? 'Vale:' : ''}
    ${js.length > 1 ? js.map(v => `<button class="btn-mini${v === visto ? ' btn-pri' : ''}"
        onclick="vigCob['${cid}']='${v}'; pintar()">${esc(nomeJogo(v))}${v === hoje ? ' (hoje)' : ''}</button>`).join('') : ''}
    ${ehAdmin ? `<button class="btn-mini" onclick="novaVigencia('${cid}')">+ Mudar a partir de uma data</button>` : ''}
    ${ehAdmin && js.length > 1 && visto !== js[0]
      ? `<button class="btn-mini btn-perigo" onclick="excluirVigencia('${cid}')">Apagar esta data</button>` : ''}
  </div>`;
}

function novaVigencia(cid) {
  if (!ehAdmin) return;
  const c = cargoDe(cid);
  modal(`Mudar a cobertura de ${esc(c?.nome || '')} a partir de uma data`, `
    <div class="campo">
      <label>A partir de</label>
      <input type="date" id="vig-data">
      <small class="dica">O sistema copia os numeros que valiam nessa data, e voce
        edita a copia. Antes dela continua valendo o que esta gravado: as escalas que ja
        passaram nao mudam. Vale para o gerador, para as diarias e para a impressao.</small>
    </div>`, `<span></span>
    <div style="display:flex;gap:10px">
      <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" onclick="salvarNovaVigencia('${cid}')">Criar</button>
    </div>`);
}

async function salvarNovaVigencia(cid) {
  if (!(await garantirSessao())) return;
  const d = (document.getElementById('vig-data') || {}).value;
  if (!d) { toast('Escolha a data.', 'erro'); return; }
  if (d <= VIG_BASE) { toast('Escolha uma data mais recente.', 'erro'); return; }
  if (jogosDoCargo(cid).includes(d)) { toast('Ja existe essa data: e so clicar nela.', 'erro'); return; }
  const base = jogoEmVigor(cid, d);
  const copia = COBERTURA.filter(c => c.cargo_id === cid && doJogo(c, base)).map(c => {
    const x = Object.assign({}, c);
    delete x.id; delete x.created_at; delete x.criado_em; delete x.atualizado_em;
    x.valido_de = d;
    return x;
  });
  if (!copia.length) { toast('Este cargo nao tem cobertura para copiar.', 'erro'); return; }
  const { data, error } = await sb.from('escala_cobertura').insert(copia).select();
  if (error) { toast('Nao salvou: ' + error.message, 'erro'); return; }
  registrar('Gente por dia: nova data', `${nomeDoId(cid)}: a partir de ${dataBR(d)}`, { versao: null });
  COBERTURA = COBERTURA.concat(data);
  vigCob[cid] = d;
  fecharModal(); pintar(); toast('Criado. Agora edite os numeros desta data.', 'ok');
}

async function excluirVigencia(cid) {
  const v = jogoVisto(cid);
  if (!v || v === jogosDoCargo(cid)[0]) return;
  if (!confirm(`Apagar a cobertura de ${cargoDe(cid)?.nome || ''} ${nomeJogo(v)}? `
    + 'Nesses dias volta a valer a data anterior.')) return;
  if (!(await garantirSessao())) return;
  const { error } = await sb.from('escala_cobertura').delete().eq('cargo_id', cid).eq('valido_de', v);
  if (error) { toast('Nao apagou: ' + error.message, 'erro'); return; }
  registrar('Gente por dia: data apagada', `${nomeDoId(cid)}: ${nomeJogo(v)}`, { versao: null });
  COBERTURA = COBERTURA.filter(c => !(c.cargo_id === cid && doJogo(c, v)));
  delete vigCob[cid];
  pintar(); toast('Apagado.', 'ok');
}

function telaCobertura() {
  const cargos = cargosDaUnidade();
  if (!cargos.length) return '<div class="vazio">Esta unidade nao tem cargos.</div>';

  const blocos = cargos.map(s => {
    const jv = jogoVisto(s.id);
    const linhas = COBERTURA.filter(c => c.cargo_id === s.id && doJogo(c, jv));
    const rotulos = [...new Set(linhas.map(c => c.rotulo))]
      .sort((a, b) => (a === 'Total do dia') - (b === 'Total do dia') || a.localeCompare(b, 'pt-BR'));
    const pega = (rot, d) => linhas.find(c => c.rotulo === rot && c.dia_semana === d);

    return `
      <div class="linha-tit">
        <h2 class="disp">${esc(s.nome)}</h2>
        <span class="sub">quadro ${s.pessoas_previstas ?? '—'}
          ${ehAdmin ? `&nbsp; <button class="btn-mini" onclick="abrirExigencia('${s.id}', null)">+ Nova exigencia</button>` : ''}</span>
      </div>
      ${barraVigencia(s.id)}
      ${rotulos.length ? `
      <div class="tbox">
        <table class="t-fixa">
          <colgroup><col style="width:24%"><col>${
            DIAS.map(() => '<col style="width:82px">').join('')}<col style="width:96px"></colgroup>
          <thead><tr><th>Exigencia</th><th>Turnos que contam</th>${DIAS.map(d => `<th class="num">${d}</th>`).join('')}<th></th></tr></thead>
          <tbody>
            ${rotulos.map(rot => {
              const ex = pega(rot, 0) || linhas.find(c => c.rotulo === rot);
              const extras = (ex.cargos_extra || []).map(id => cargoDe(id)?.nome).filter(Boolean);
              // acumula agora e dia a dia: a linha resume em que dias vale
              const acum = DIAS.map((d, i) => pega(rot, i)?.extra_acumula ? d : null).filter(Boolean);
              const quemEx = (ex.extra_pessoas || [])
                .map(id => EQUIPE.find(p => p.id === id)).filter(Boolean)
                .map(p => nomeExibido(p.nome));
              return `<tr>
                <td><strong>${esc(rot)}</strong>${extras.length
                  ? `<div class="sub" style="font-size:13px">ou ${esc(
                      quemEx.length ? quemEx.join(', ') : extras.join(', '))}${
                      ex.extra_so_na_folga !== false ? ', so na folga' : ', qualquer dia'}${
                      ex.extra_ate ? ', ate ' + esc(ex.extra_ate.split('-').reverse().join('/')) : ''}${
                      acum.length === 7 ? ', acumulando'
                        : acum.length ? ', acumulando ' + esc(acum.join(' ')) : ''}</div>` : ''}</td>
                <td>${(() => {
                  // o turno pode contar so em alguns dias: mostra o que vale
                  // sempre, e embaixo o que e so de alguns dias
                  const ls = DIAS.map((_, d) => pega(rot, d)?.turnos || []);
                  const fixo = (ex.turnos || []).filter(c => ls.every(l => l.indexOf(c) >= 0));
                  const soAlguns = [...new Set([].concat(...ls))].filter(c => fixo.indexOf(c) < 0);
                  if (!soAlguns.length) return selosTurnos(ex.turnos);
                  const quais = DIAS.map((d, i) => soAlguns.some(c => ls[i].indexOf(c) >= 0) ? d : null)
                    .filter(Boolean);
                  return selosTurnos(fixo)
                    + `<div class="sub" style="font-size:13px">${selosTurnos(soAlguns)} so ${esc(quais.join(' '))}</div>`;
                })()}${(() => {
                  const tetos = DIAS.map((_, d) => pega(rot, d)?.maximo)
                    .filter(x => x !== null && x !== undefined);
                  if (!tetos.length) return '';
                  const min = Math.min(...tetos), max = Math.max(...tetos);
                  return `<div class="sub" style="font-size:13px">teto ${
                    min === max ? min : min + ' a ' + max} por dia</div>`;
                })()}</td>
                ${DIAS.map((_, d) => {
                  const c = pega(rot, d);
                  if (!c) return '<td class="num">—</td>';
                  return `<td class="num">${ehAdmin
                    ? `<input type="number" min="0" value="${c.minimo}" style="width:56px;text-align:right;min-height:34px;padding:4px 6px;border:1px solid var(--borda2);border-radius:7px"
                         onchange="salvarCobertura('${c.id}', this.value, this)">`
                    : c.minimo}</td>`;
                }).join('')}
                <td style="text-align:right">${ehAdmin
                  ? `<button class="btn-mini" onclick="abrirExigencia('${s.id}', ${JSON.stringify(rot).replace(/"/g, '&quot;')})">Editar</button>`
                  : ''}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>` : `<div class="vazio aviso" style="text-align:left">
        <strong>Sem cobertura definida.</strong> Enquanto estiver assim, o gerador nao escala
        ninguem para este cargo e nao aponta falta${s.pessoas_previstas
          ? ` — os ${s.pessoas_previstas} posto(s) do quadro ficam de fora` : ''}.
        ${ehAdmin ? 'Use o <strong>+ Nova exigencia</strong> aqui em cima.' : ''}</div>`}`;
  }).join('');

  return `
    <div class="linha-tit"><h2 class="disp">Gente por dia</h2></div>
    <div class="sub">Cada linha e uma <strong>exigencia</strong>: quantas pessoas o cargo precisa
      naquele dia, e quais turnos contam para atender. Mais de um turno pode atender a mesma
      exigencia — e o caso do caixa, onde o diurno e coberto pela pessoa das 08:00 nos dias dela
      e pelo intermediario nas folgas dela. Sem turno nenhum marcado, qualquer turno de trabalho conta
      (e o "Total do dia" do garcom e do cumim).
      ${ehAdmin ? 'Quando outro cargo resolve a mesma exigencia (o auxiliar de bar cobrindo a folga do chefe), marque ele em "Quem mais pode cobrir". Mude o numero e ele salva sozinho.' : 'So administrador altera.'}</div>
    ${blocos}
  `;
}

// A letra sozinha nao diz nada para quem abre a tela pela primeira vez:
// o selo vem sempre com o nome do turno ao lado.
function selosTurnos(turnos) {
  if (!turnos || !turnos.length) return '<span class="tag t-off">qualquer turno</span>';
  return turnos.map(c => {
    const t = turnoDe(c);
    return `<span style="white-space:nowrap"><span class="cod" style="background:${
      esc(t?.cor || '#888')}">${esc(c)}</span> ${esc(t?.nome || c)}</span>`;
  }).join(' &middot; ');
}

// nome do turno para texto corrido ("Intermediario 11:36 as 22:00")
function nomeTurno(cod, comHora) {
  const t = turnoDe(cod);
  if (!t) return cod;
  const h = comHora && t.hora_inicio && t.hora_fim
    ? ' ' + hhmm(t.hora_inicio) + ' as ' + hhmm(t.hora_fim) : '';
  return t.nome + h;
}

function _marcadoX(id, padrao) {
  const el = document.getElementById(id);
  return el ? el.checked : padrao;
}

// A lista de "so estas pessoas". Marcar cargo diz QUAL equipe socorre;
// marcar gente aqui diz QUEM, dentro dela. Nada marcado = a equipe
// inteira, que era o unico jeito antes deste campo existir.
// Serve para o posto que e responsabilidade, nao so par de maos: na
// Supervisao quem socorre tem de ter experiencia para responder pela
// casa, e nao pode ser quem o gerador achar mais barato.
function listaPessoasExtra(cobrem, nomeadas) {
  const gente = equipeDaUnidade()
    .filter(p => p.status !== 'desligado' && p.tipo_contrato !== 'diarista')
    .filter(p => cobrem.has(p.cargo_id))
    .sort((a, b) => (cargoDe(a.cargo_id)?.nome || '').localeCompare(cargoDe(b.cargo_id)?.nome || '', 'pt-BR')
      || (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  if (!gente.length) {
    return `<div class="sub">Marque um cargo acima para poder escolher pessoas.</div>`;
  }
  return `<label style="font-size:13px;color:var(--tinta2);text-transform:uppercase;
      letter-spacing:.04em;font-weight:700">So estas pessoas</label>
    <div class="grade-check" style="margin-top:6px">
      ${gente.map(p => `<label class="check" style="font-size:15px">
        <input type="checkbox" class="x-pessoa" value="${esc(p.id)}"
               data-cargo="${esc(p.cargo_id)}" ${nomeadas.has(p.id) ? 'checked' : ''}>
        <span>${esc(nomeExibido(p.nome))}<span class="sub2">${
          esc(cargoDe(p.cargo_id)?.nome || '')}</span></span>
      </label>`).join('')}
    </div>
    <div class="sub" style="margin-top:6px">Nenhuma marcada = <strong>qualquer uma</strong>
      dos cargos acima, que e o normal. Marque so quando o posto exigir gente
      especifica &mdash; a supervisao, por exemplo, onde quem responde precisa de
      experiencia. Gente de cargo que voce desmarcar acima e ignorada ao salvar.</div>`;
}

// o cabecalho da coluna "Tambem conta" mostra qual turno foi escolhido
function repintarCabExtra() {
  const el = document.getElementById('x-cab-extra');
  if (!el) return;
  const cods = [...document.querySelectorAll('.x-turno-x')]
    .filter(i => i.checked).map(i => i.value);
  el.textContent = cods.length
    ? 'Tambem conta ' + cods.map(c => nomeTurno(c)).join(' / ')
    : 'Tambem conta';
}

// repinta a lista quando o usuario marca ou desmarca um cargo,
// guardando quem ja estava marcado
function repintarPessoasExtra() {
  const caixa = document.getElementById('x-pessoas');
  if (!caixa) return;
  const cobrem = new Set([...document.querySelectorAll('.x-cobre')]
    .filter(i => i.checked).map(i => i.value));
  const nomeadas = new Set([...document.querySelectorAll('.x-pessoa')]
    .filter(i => i.checked).map(i => i.value));
  caixa.innerHTML = listaPessoasExtra(cobrem, nomeadas);
}

// Cria ou edita uma exigencia inteira (as 7 linhas de uma vez).
function abrirExigencia(cargoId, rotulo) {
  if (!ehAdmin) return;
  const jv = jogoVisto(cargoId);
  const linhas = COBERTURA.filter(c => c.cargo_id === cargoId && c.rotulo === rotulo && doJogo(c, jv));
  const base = linhas[0];
  const trab = TURNOS.filter(t => t.unidade_id === unidadeAtual && t.trabalha);
  // Os turnos sempre foram por dia da semana no banco. Aqui a janela
  // le os sete dias e separa em duas listas: o que conta TODO dia
  // (base) e o que conta so em alguns (extras). E assim que o
  // intermediario passa a valer pela manha e pela noite na sexta e no
  // sabado, sem valer no resto da semana.
  const listas = DIAS.map((_, i) =>
    (linhas.find(x => x.dia_semana === i) || {}).turnos || []);
  const marcados = new Set(trab.map(t => t.codigo)
    .filter(c => listas.every(l => l.indexOf(c) >= 0)));
  const extraT = new Set(trab.map(t => t.codigo)
    .filter(c => !marcados.has(c) && listas.some(l => l.indexOf(c) >= 0)));
  const extraD = new Set(DIAS.map((_, i) => i)
    .filter(i => [...extraT].some(c => listas[i].indexOf(c) >= 0)));
  // Quem mais pode cobrir: qualquer cargo da unidade que o cadastro
  // deixe cobrir. Os do mesmo setor vem primeiro, porque sao o caso
  // comum; os de fora precisam do nome do setor para nao confundir.
  const dono = cargoDe(cargoId);
  const irmaos = cargosDaUnidade()
    .filter(c => c.id !== cargoId && c.pode_cobrir !== false)
    .map(c => ({ ...c, fora: c.setor_id !== dono?.setor_id }))
    .sort((a, b) => (a.fora - b.fora)
      || (setorDe(a.setor_id)?.nome || '').localeCompare(setorDe(b.setor_id)?.nome || '', 'pt-BR')
      || a.nome.localeCompare(b.nome, 'pt-BR'));
  const cobrem = new Set(base?.cargos_extra || []);
  const soFolga = base ? base.extra_so_na_folga !== false : true;
  const nomeadas = new Set(base?.extra_pessoas || []);

  modal(rotulo ? `Exigencia: ${esc(rotulo)}` : 'Nova exigencia', `
    <div class="campos">
      <div class="campo largo"><label>Nome da exigencia</label>
        <input id="x-rotulo" value="${esc(rotulo || '')}" placeholder="ex.: Jantar, Diurno, Total do dia"></div>

      <div class="campo largo">
        <label>Turnos que contam, todo dia</label>
        <div style="display:flex;flex-wrap:wrap;gap:12px;padding-top:4px">
          ${trab.map(t => `<label class="check" style="font-size:15px">
            <input type="checkbox" class="x-turno" value="${esc(t.codigo)}" ${marcados.has(t.codigo) ? 'checked' : ''}>
            <span><span class="cod" style="background:${esc(t.cor)}">${esc(t.codigo)}</span> ${esc(t.nome)}
              <span class="sub">${esc(hhmm(t.hora_inicio))} as ${esc(hhmm(t.hora_fim))}</span></span>
          </label>`).join('')}
        </div>
        <div class="sub" style="margin-top:6px">Nenhum marcado = qualquer turno de trabalho conta.
          Para um turno valer <strong>so em alguns dias</strong>, use a tabela la embaixo.</div>
      </div>

      ${irmaos.length ? `<div class="campo largo">
        <label>Quem mais pode cobrir</label>
        <div class="grade-check">
          ${irmaos.map(c => `<label class="check" style="font-size:15px">
            <input type="checkbox" class="x-cobre" value="${c.id}" ${cobrem.has(c.id) ? 'checked' : ''}
                   onchange="repintarPessoasExtra()">
            <span>${esc(c.nome)}${c.fora
              ? `<span class="sub2">${esc(setorDe(c.setor_id)?.nome || 'outro setor')}</span>` : ''}</span>
          </label>`).join('')}
        </div>
        <div id="x-pessoas" style="margin-top:12px">${listaPessoasExtra(cobrem, nomeadas)}</div>
        <label class="check" style="margin-top:10px">
          <input type="checkbox" id="x-so-folga" ${soFolga ? 'checked' : ''}>
          <span>So quando o <strong>${esc(dono?.nome || 'cargo dono')}</strong> estiver de folga</span>
        </label>
        <div style="display:flex;gap:8px;align-items:center;margin-top:10px">
          <span>Vale ate</span>
          <input type="date" id="x-extra-ate" value="${esc(base?.extra_ate || '')}" style="max-width:170px">
          <span class="sub">em branco = sempre</span>
        </div>
        ${(() => {
          // turno de pessoa nomeada na lista = e por ele que se cobre
          const nn = trab.filter(t => t.especial
            && (marcados.has(t.codigo) || extraT.has(t.codigo)));
          if (!nn.length) return '';
          const comuns = trab.filter(t => !t.especial
            && (marcados.has(t.codigo) || extraT.has(t.codigo)));
          return `<div class="sub" style="margin-top:10px;border-left:3px solid var(--teal);
            padding-left:10px">Quem cobre entra pelo turno
            ${nn.map(t => `<span class="cod" style="background:${esc(t.cor)}">${esc(t.codigo)}</span>
              <strong>${esc(t.nome)}</strong>`).join(', ')} &mdash; e so quem tiver esse turno
            marcado na ficha dela.${comuns.length ? ` O turno
            ${comuns.map(t => `<strong>${esc(t.nome)}</strong>`).join(' / ')} e do
            <strong>dono</strong> do posto: liberar ele para mais gente nao deixa essa gente
            cobrir aqui.` : ''}</div>`;
        })()}
        <details style="margin-top:8px">
          <summary class="sub" style="cursor:pointer">Como funciona a cobertura</summary>
          <div class="sub" style="margin-top:6px">A exigencia e do <strong>${esc(dono?.nome || 'cargo')}</strong>.
            Marque quem tambem resolve, para o sistema nao acusar falta.
            <br>Com <em>so na folga</em> marcado (o normal), o substituto so conta no dia em que
            ninguem do cargo dono esta disponivel: no Bar, o intermediario e do chefe, e o
            auxiliar so entra na folga dele. Desmarcado, qualquer um dos dois resolve em
            qualquer dia.
            <br>Se a exigencia aceita um turno <strong>de pessoa nomeada</strong> (C, D, L),
            e so por ele que se cobre. E para isso que esse tipo de turno existe: o turno
            comum da lista fica sendo do dono do posto, e a porta do substituto tranca
            sozinha. Assim liberar o Intermediario para as auxiliares do jantar, por causa
            da sexta e do sabado, nao deixa nenhuma delas assumir a chefia da cozinha.</div>
        </details>
      </div>` : ''}

      <div class="campo largo">
        <label>Dia a dia</label>
        <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:6px 0 10px">
          <span class="sub">Turno que conta <strong>so em alguns dias</strong>:</span>
          ${trab.map(t => `<label class="check" style="font-size:15px">
            <input type="checkbox" class="x-turno-x" value="${esc(t.codigo)}" ${extraT.has(t.codigo) ? 'checked' : ''}
                   onchange="repintarCabExtra()">
            <span><span class="cod" style="background:${esc(t.cor)}">${esc(t.codigo)}</span> ${esc(t.nome)}
              <span class="sub">${esc(hhmm(t.hora_inicio))} as ${esc(hhmm(t.hora_fim))}</span></span>
          </label>`).join('')}
        </div>
        <div class="tbox"><table class="tdia">
          <thead><tr>
            <th>Dia</th>
            <th class="num">Minimo</th>
            <th class="num">Ideal</th>
            <th class="num">Teto</th>
            <th class="num" id="x-cab-extra">${extraT.size
              ? 'Tambem conta ' + [...extraT].map(c => nomeTurno(c)).join(' / ')
              : 'Tambem conta'}</th>
            ${irmaos.length ? '<th class="num">Acumula</th>' : ''}
          </tr></thead>
          <tbody>
            ${DIAS.map((d, i) => {
              const c = linhas.find(x => x.dia_semana === i);
              return `<tr>
                <td><strong>${d}</strong></td>
                <td class="num"><input type="number" min="0" class="x-min" data-dia="${i}"
                      value="${c?.minimo ?? 0}"></td>
                <td class="num"><input type="number" min="0" class="x-ideal" data-dia="${i}"
                      value="${c?.ideal ?? ''}" placeholder="-"></td>
                <td class="num"><input type="number" min="0" class="x-max" data-dia="${i}"
                      value="${c?.maximo ?? ''}" placeholder="-"></td>
                <td class="num"><input type="checkbox" class="x-dia-x" value="${i}"
                      ${extraD.has(i) ? 'checked' : ''}></td>
                ${irmaos.length ? `<td class="num"><input type="checkbox" class="x-acum" data-dia="${i}"
                      ${c?.extra_acumula ? 'checked' : ''}></td>` : ''}
              </tr>`;
            }).join('')}
          </tbody>
        </table></div>
        <details style="margin-top:10px">
          <summary class="sub" style="cursor:pointer">O que cada coluna faz</summary>
          <div class="sub" style="margin-top:6px">
            <strong>Minimo</strong> &mdash; o piso. Menos que isso vira diaria.
            <br><strong>Ideal</strong> &mdash; em branco, nao se cobra. Com numero, e onde a
            casa quer estar: o gerador persegue, mas se so der o minimo ele fecha o dia
            assim mesmo e avisa &mdash; <strong>nao chama diarista por causa do ideal</strong>.
            <br><strong>Teto</strong> &mdash; em branco, sem teto: o gerador poe quanta gente
            sobrar. Com teto, a sobra vai para os dias de teto maior, e assim voce escolhe
            onde ela cai.
            <br><strong>Tambem conta</strong> &mdash; o turno escolhido ali em cima passa a
            contar nesta exigencia, so nos dias marcados. Serve para o turno que atravessa
            dois servicos: o <strong>Intermediario</strong> (11:36 as 22:00) pega o fim do
            almoco e o jantar, entao marcado no Almoco e no Jantar da aux. de cozinha, na sexta
            e no sabado, uma pessoa so conta nas duas &mdash; uma pessoa no lugar de duas
            diarias. So vale quem tiver esse turno liberado na ficha
            (<em>Turnos que ela pode receber</em>): e por ai que voce escolhe QUEM faz o
            horario esticado. Se nada estiver marcado em <em>Turnos que contam, todo dia</em>,
            esta coluna e ignorada, porque "qualquer turno" ja inclui tudo.
            ${irmaos.length ? `<br><strong>Acumula</strong> &mdash; desmarcado (o normal), quem
            cobre troca de posto: sai da conta do cargo dela e o buraco muda de lugar, o que
            so serve quando o cargo de origem tem gente sobrando. Marcado, ela faz os dois no
            mesmo dia e continua contando nos dois &mdash; serve quando o posto e
            responsabilidade, como a recepcionista que responde pela supervisao sem deixar a
            recepcao. E dia a dia porque o movimento nao e igual todo dia: na Supervisao ela
            acumula de segunda a sabado e no domingo sai mesmo, porque domingo a casa enche e
            um nao da conta dos dois postos.` : ''}
          </div>
        </details>
      </div>
    </div>
  `, `
    ${rotulo ? `<button class="btn-mini btn-perigo" onclick="excluirExigencia('${cargoId}', ${JSON.stringify(rotulo).replace(/"/g, '&quot;')})">Excluir exigencia</button>` : '<span></span>'}
    <div style="display:flex;gap:10px">
      <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" onclick="salvarExigencia('${cargoId}', ${rotulo ? JSON.stringify(rotulo).replace(/"/g, '&quot;') : 'null'})">Salvar</button>
    </div>
  `);
}

async function salvarExigencia(cargoId, rotuloAntigo) {
  if (!(await garantirSessao())) return;
  const rotulo = document.getElementById('x-rotulo').value.trim();
  if (!rotulo) { toast('De um nome a exigencia.', 'erro'); return; }
  const turnos = [...document.querySelectorAll('.x-turno')].filter(i => i.checked).map(i => i.value);
  // turno que so conta em alguns dias da semana
  const turnosEx = [...document.querySelectorAll('.x-turno-x')].filter(i => i.checked).map(i => i.value);
  const diasEx = new Set([...document.querySelectorAll('.x-dia-x')]
    .filter(i => i.checked).map(i => Number(i.value)));
  const extras = [...document.querySelectorAll('.x-cobre')].filter(i => i.checked).map(i => i.value);
  const jv = jogoVisto(cargoId);           // o jogo (data de inicio) que esta na tela
  // so vale nomear gente dos cargos que ficaram marcados
  const nomeadas = [...document.querySelectorAll('.x-pessoa')]
    .filter(i => i.checked && extras.indexOf(i.dataset.cargo) >= 0).map(i => i.value);
  const linhas = [...document.querySelectorAll('.x-min')].map(i => ({
    cargo_id: cargoId,
    dia_semana: Number(i.dataset.dia),
    rotulo,
    turnos: (() => {
      if (!turnos.length) return null;            // qualquer turno ja inclui tudo
      const d = Number(i.dataset.dia);
      return [...new Set(turnos.concat(diasEx.has(d) ? turnosEx : []))];
    })(),
    cargos_extra: extras,
    extra_pessoas: nomeadas.length ? nomeadas : null,
    extra_so_na_folga: _marcadoX('x-so-folga', true),
    extra_ate: (document.getElementById('x-extra-ate') || {}).value || null,
    extra_acumula: (() => {
      const cx = document.querySelector(`.x-acum[data-dia="${i.dataset.dia}"]`);
      return cx ? cx.checked : false;
    })(),
    ...(jv !== null ? { valido_de: jv } : {}),
    minimo: Math.max(0, Number(i.value) || 0),
    maximo: (() => {
      const campo = document.querySelector(`.x-max[data-dia="${i.dataset.dia}"]`);
      const v = campo ? campo.value.trim() : '';
      return v === '' ? null : Math.max(0, Number(v) || 0);
    })(),
    ideal: (() => {
      const campo = document.querySelector(`.x-ideal[data-dia="${i.dataset.dia}"]`);
      const v = campo ? campo.value.trim() : '';
      return v === '' ? null : Math.max(0, Number(v) || 0);
    })(),
  }));

  // como estava, para o historico dizer o que mudou
  const velhas = COBERTURA.filter(c => c.cargo_id === cargoId
    && c.rotulo === (rotuloAntigo || rotulo) && doJogo(c, jv));
  if (rotuloAntigo && rotuloAntigo !== rotulo) {
    let q = sb.from('escala_cobertura').delete().eq('cargo_id', cargoId).eq('rotulo', rotuloAntigo);
    if (jv !== null) q = q.eq('valido_de', jv);
    const { error } = await q;
    if (error) { toast('Nao salvou: ' + error.message, 'erro'); return; }
    COBERTURA = COBERTURA.filter(c => !(c.cargo_id === cargoId && c.rotulo === rotuloAntigo && doJogo(c, jv)));
  }
  const { data, error } = await sb.from('escala_cobertura')
    .upsert(linhas, { onConflict: jv !== null ? 'cargo_id,dia_semana,rotulo,valido_de' : 'cargo_id,dia_semana,rotulo' }).select();
  if (error) { toast('Nao salvou: ' + error.message, 'erro'); return; }
  COBERTURA = COBERTURA.filter(c => !(c.cargo_id === cargoId && c.rotulo === rotulo && doJogo(c, jv))).concat(data);
  registrarExigencia(cargoId, rotulo, jv, velhas, data || []);
  fecharModal(); pintar(); toast('Salvo.', 'ok');
}

// O historico de uma exigencia: sao 7 linhas (uma por dia da semana), e
// a mesma mudanca nos 7 dias aparece uma vez so.
function registrarExigencia(cargoId, rotulo, jv, velhas, novas) {
  const titulo = `${nomeDoId(cargoId)} / ${rotulo}${jv !== null && jv !== undefined ? ' (' + nomeJogo(jv) + ')' : ''}`;
  if (!velhas.length) { registrar('Gente por dia: exigencia criada', titulo, { versao: null }); return; }
  const porDia = {};
  velhas.forEach(c => { porDia[c.dia_semana] = c; });
  const grupos = {}, ordem = [];
  novas.slice().sort((a, b) => a.dia_semana - b.dia_semana).forEach(n => {
    const m = oQueMudou(porDia[n.dia_semana] || {}, n);
    (m ? m.split('; ') : []).forEach(parte => {
      if (/^(dia semana|cargo|a partir de):/.test(parte)) return;
      if (!grupos[parte]) { grupos[parte] = []; ordem.push(parte); }
      grupos[parte].push(DIAS[n.dia_semana]);
    });
  });
  if (!ordem.length) return;
  registrar('Gente por dia alterado', titulo + ': ' + ordem.map(k =>
    (grupos[k].length === 7 ? '' : grupos[k].join(', ') + ' - ') + k).join('; '), { versao: null });
}

async function excluirExigencia(cargoId, rotulo) {
  if (!confirm(`Excluir a exigencia "${rotulo}" deste cargo?`)) return;
  if (!(await garantirSessao())) return;
  const jv = jogoVisto(cargoId);
  let q = sb.from('escala_cobertura').delete().eq('cargo_id', cargoId).eq('rotulo', rotulo);
  if (jv !== null) q = q.eq('valido_de', jv);
  const { error } = await q;
  if (error) { toast('Nao excluiu: ' + error.message, 'erro'); return; }
  registrar('Gente por dia: exigencia excluida', `${nomeDoId(cargoId)} / ${rotulo}`, { versao: null });
  COBERTURA = COBERTURA.filter(c => !(c.cargo_id === cargoId && c.rotulo === rotulo && doJogo(c, jv)));
  fecharModal(); pintar(); toast('Excluida.', 'ok');
}

async function salvarCobertura(id, valor, el) {
  if (!(await garantirSessao())) return;
  const n = Math.max(0, Number(valor) || 0);
  const { error } = await sb.from('escala_cobertura').update({ minimo: n }).eq('id', id);
  if (error) { toast('Nao salvou: ' + error.message, 'erro'); return; }
  const c = COBERTURA.find(x => x.id === id);
  if (c && c.minimo !== n) {
    registrar('Gente por dia alterado', `${nomeDoId(c.cargo_id)} / ${c.rotulo}: ${DIAS[c.dia_semana]} - minimo: ${c.minimo} -> ${n}`,
      { versao: null });
  }
  if (c) c.minimo = n;
  if (el) { el.style.borderColor = 'var(--ok)'; setTimeout(() => { el.style.borderColor = 'var(--borda2)'; }, 900); }
}

// ════════════════════════════════════════════════════════════════
// FERIADOS
// ════════════════════════════════════════════════════════════════
function telaFeriados() {
  const hoje = new Date().toISOString().slice(0, 10);
  const fs = FERIADOS.filter(f => f.unidade_id === unidadeAtual);
  const futuros = fs.filter(f => f.data >= hoje), passados = fs.filter(f => f.data < hoje);

  const tabela = (lista, vazio) => lista.length ? `
    <div class="tbox"><table>
      <thead><tr><th>Data</th><th>Dia</th><th>Feriado</th><th>Tipo</th><th></th></tr></thead>
      <tbody>${lista.map(f => {
        const [a, m, d] = f.data.split('-').map(Number);
        const ds = DIAS[new Date(a, m - 1, d).getDay()];
        return `<tr>
          <td><strong>${dataBR(f.data)}</strong></td>
          <td>${ds}</td>
          <td>${esc(f.nome)}</td>
          <td>${f.tipo === 'facultativo' ? '<span class="tag t-off">facultativo</span>' : '<span class="tag t-av">feriado</span>'}</td>
          <td style="text-align:right">${ehAdmin ? `<button class="btn-mini" onclick="abrirFeriado('${f.id}')">Editar</button>` : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>` : `<div class="vazio">${vazio}</div>`;

  return `
    <div class="linha-tit">
      <h2 class="disp">Feriados</h2>
      ${ehAdmin ? '<button class="btn-pri" onclick="abrirFeriado()">+ Novo feriado</button>' : ''}
    </div>
    <div class="sub">Quem trabalha no feriado ganha 1 folga compensatoria em ate 30 dias,
      marcada com 7 dias de antecedencia. Quem ja estava de folga ou faltou nao ganha.</div>
    ${tabela(futuros, 'Nenhum feriado daqui para frente.')}
    ${passados.length ? `<div class="linha-tit"><h2 class="disp">Ja passaram</h2></div>${tabela(passados, '')}` : ''}
    ${blocoEspeciais()}
  `;
}

// ════════════════════════════════════════════════════════════════
// DIAS COM HORARIO ESPECIAL
// Dia em que a casa abre so um periodo. Naquele dia existe UM turno
// e mais nenhum - nem o turno de sempre da pessoa, nem o turno fixo
// dela. Vale para todos os setores.
// ════════════════════════════════════════════════════════════════
function blocoEspeciais() {
  const hoje = new Date().toISOString().slice(0, 10);
  const lista = ESPECIAIS
    .filter(e => e.unidade_id === unidadeAtual && e.data >= hoje)
    .sort((a, b) => a.data.localeCompare(b.data));

  const linhas = lista.map(e => {
    const [a, m, d] = e.data.split('-').map(Number);
    const cedo = e.tipo === 'fecha_cedo' || (!e.turno_codigo && e.hora_fim);
    const t = TURNOS.find(x => x.unidade_id === unidadeAtual && x.codigo === e.turno_codigo);
    const faixa = t ? `${t.hora_inicio.slice(0, 5)} as ${t.hora_fim.slice(0, 5)}` : '';
    const sU = SETORES.filter(x => x.unidade_id === unidadeAtual && x.ativo !== false);
    const fechadoTudo = !e.turno_codigo && !e.hora_fim && sU.length > 0
      && sU.every(x => (e.setores_fora || []).indexOf(x.id) >= 0);
    const como = fechadoTudo
      ? '<strong>Unidade fechada</strong> &middot; ninguem trabalha'
      : cedo
      ? `<strong>Fecha mais cedo</strong> &middot; ${e.turno_codigo
            ? `todos entram no ${esc(e.turno_codigo)}` : 'cada um no seu horario'},
         saem as ${esc((e.hora_fim || '').slice(0, 5))}`
      : `<span class="tag t-av">${esc(e.turno_codigo || '?')}</span>
         ${t ? `Turno unico &middot; ${esc(t.nome)} &middot; ${faixa}` : '<em>turno nao encontrado</em>'}`;
    const quem = (e.turnos_origem || []).length
      ? `<br><span class="sub">trabalha quem e do turno ${esc((e.turnos_origem || []).join(', '))}</span>`
      : '';
    const fch = (e.setores_fora || []).length && !fechadoTudo
      ? `<br><span class="sub">nao abre: ${(e.setores_fora || [])
          .map(id => esc((SETORES.find(x => x.id === id) || {}).nome || '?')).join(', ')}</span>`
      : '';
    const nums = (e.ajustes || []).length
      ? `<br><span class="sub">numeros proprios: ${(e.ajustes || []).map(x =>
          esc(((CARGOS.find(c => c.id === x.cargo_id) || {}).nome || '?')
            + (x.rotulo ? ' / ' + x.rotulo : '')
            + ' ' + (x.minimo ?? '-') + ' a ' + (x.maximo ?? '-'))).join('; ')}</span>`
      : '';
    return `<tr>
      <td><strong>${dataBR(e.data)}</strong></td>
      <td>${DIAS[new Date(a, m - 1, d).getDay()]}</td>
      <td>${como}</td>
      <td>${esc(e.descricao || '')}${(e.setores_abrem || []).length
        ? `<br><span class="sub">abre tambem: ${(e.setores_abrem || [])
            .map(id => esc((SETORES.find(x => x.id === id) || {}).nome || '?')).join(', ')}</span>`
        : ''}${quem}${fch}${nums}</td>
      <td style="text-align:right">${ehAdmin
        ? `<button class="btn-mini" onclick="abrirEspecial('${e.id}')">Editar</button>` : ''}</td>
    </tr>`;
  }).join('');

  return `
    <div class="linha-tit" style="margin-top:28px">
      <h2 class="disp">Dias com horario especial</h2>
      ${ehAdmin ? '<button class="btn-pri" onclick="abrirEspecial()">+ Novo dia</button>' : ''}
    </div>
    <div class="sub">Dia em que a casa nao funciona como de costume. Existem dois jeitos:
      <br><strong>Fecha mais cedo</strong> &mdash; cada um entra no horario normal dele e
      todos saem na mesma hora. A cobertura e a mesma de qualquer outro dia daquele dia da
      semana. Ex.: 24 e 31 de dezembro, so almoco, todos saem as 17:24.
      <br><strong>Turno unico</strong> &mdash; existe um turno so, e ele vale para todo mundo,
      inclusive para quem tem turno fixo. As exigencias do periodo que nao abre deixam de ser
      cobradas e nao viram diaria. Ex.: 25 de dezembro e 1&ordm; de janeiro, so jantar.</div>
    ${lista.length
      ? `<div class="tbox"><table>
          <thead><tr><th>Data</th><th>Dia</th><th>Como funciona</th><th>Observacao</th><th></th></tr></thead>
          <tbody>${linhas}</tbody></table></div>`
      : '<div class="vazio">Nenhum dia com horario especial daqui para frente.</div>'}
  `;
}

function abrirEspecial(id) {
  if (!ehAdmin) return;
  const e = id ? ESPECIAIS.find(x => x.id === id) : null;
  const ts = TURNOS.filter(t => t.unidade_id === unidadeAtual && t.trabalha)
    .sort((a, b) => (a.hora_inicio || '').localeCompare(b.hora_inicio || ''));
  const setoresU = SETORES.filter(x => x.unidade_id === unidadeAtual && x.ativo !== false);
  // "unidade fechada" e gravado como um dia sem horario com todos os
  // setores em "nao abre": o gerador e o validador ja entendem isso
  const fechadoTudo = !!e && !e.turno_codigo && !e.hora_fim && setoresU.length > 0
    && setoresU.every(x => (e.setores_fora || []).indexOf(x.id) >= 0);
  const tipo = fechadoTudo ? 'fechado'
    : (e && e.tipo) || (e && !e.turno_codigo && e.hora_fim ? 'fecha_cedo' : 'turno_unico');

  // cargos da unidade, para os numeros proprios do dia
  const cgs = CARGOS.filter(c => {
    const st = SETORES.find(x => x.id === c.setor_id);
    return st && st.unidade_id === unidadeAtual && c.ativo !== false;
  }).sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
  const aj = {};
  (e?.ajustes || []).forEach(x => { aj[x.cargo_id + '|' + (x.rotulo || '')] = x; });
  const rotulosDe = (cid) => {
    const rs = [...new Set(COBERTURA.filter(c => c.cargo_id === cid).map(c => c.rotulo || ''))];
    return rs.length ? rs : [''];
  };

  modal(e ? 'Dia com horario especial' : 'Novo dia com horario especial', `
    <div class="campos">
      <div class="campo"><label>Data</label>
        <input type="date" id="de-data" value="${esc(e?.data || '')}"></div>
      <div class="campo"><label>Como funciona neste dia</label>
        <select id="de-tipo" onchange="mudarTipoEspecial()">
          <option value="fecha_cedo" ${tipo === 'fecha_cedo' ? 'selected' : ''}>Fecha mais cedo (cada um no seu horario)</option>
          <option value="turno_unico" ${tipo === 'turno_unico' ? 'selected' : ''}>Turno unico (todos no mesmo horario)</option>
          <option value="fechado" ${tipo === 'fechado' ? 'selected' : ''}>Unidade fechada (ninguem trabalha)</option>
        </select></div>
    </div>
    <div class="campo largo" id="de-bl-fechado" style="display:${tipo === 'fechado' ? '' : 'none'}">
      <small class="dica">Ninguem desta unidade e escalado neste dia e nao abre diaria.
        Para quem e 5x2, o dia fechado conta como uma das duas folgas da semana.</small>
    </div>
    <div id="de-bl-resto" style="display:${tipo === 'fechado' ? 'none' : ''}">

    <div class="campos" id="de-bl-cedo" style="display:${tipo === 'fecha_cedo' ? '' : 'none'}">
      <div class="campo"><label>Todos saem as</label>
        <input type="time" id="de-fim" value="${esc((e?.hora_fim || '').slice(0, 5))}"></div>
      <div class="campo"><label>Todos entram as</label>
        <select id="de-turno-cedo">
          <option value="">cada um no horario de sempre dele</option>
          ${ts.map(t => `<option value="${esc(t.codigo)}" ${e?.turno_codigo === t.codigo ? 'selected' : ''}
            >${esc(t.codigo)} &middot; entra ${t.hora_inicio.slice(0, 5)}</option>`).join('')}
        </select></div>
      <div class="campo largo"><small class="dica">Nao adianta quem e do jantar chegar 15:00
        num dia que fecha mais cedo. Escolhendo um horario aqui, <strong>todo mundo entra
        nele</strong> e sai na hora acima. <strong>O setor que rodizia a hora de entrada fica
        de fora dessa regra</strong> &mdash; o Salao nao tem turno de sempre para trocar,
        entao cada um segue no horario que caiu para ele (Turma A 10:00, Turma B 12:00) e sai
        junto com a casa. A jornada fica menor para quem entra mais tarde, e o descanso de
        11h ja conta com a saida mais cedo.</small></div>
    </div>

    <div class="campos" id="de-bl-unico" style="display:${tipo === 'turno_unico' ? '' : 'none'}">
      <div class="campo largo"><label>Turno unico do dia</label>
        <select id="de-turno">
          <option value="">escolha...</option>
          ${ts.map(t => `<option value="${esc(t.codigo)}" ${e?.turno_codigo === t.codigo ? 'selected' : ''}
            >${esc(t.codigo)} &middot; ${esc(t.nome)} (${t.hora_inicio.slice(0, 5)} as ${t.hora_fim.slice(0, 5)})</option>`).join('')}
        </select></div>
      <div class="campo largo">
        <label>Quais setores abrem mesmo fora do horario deles?</label>
        <div style="display:flex;flex-wrap:wrap;gap:10px 18px;margin-top:6px">
          ${SETORES.filter(x => x.unidade_id === unidadeAtual && x.ativo !== false)
            .sort((a, b) => (a.ordem || 0) - (b.ordem || 0))
            .map(x => `<label class="check" style="margin:0">
              <input type="checkbox" class="de-setor" value="${x.id}"
                ${(e?.setores_abrem || []).indexOf(x.id) >= 0 ? 'checked' : ''}>
              <span>${esc(x.nome)}</span></label>`).join('')}
        </div>
        <small class="dica">Deixe desmarcado o normal. Um setor so e exigido neste dia
          quando a cobertura dele bate com o turno do dia, ou quando o turno dele
          atravessa o dia inteiro (o Intermediario). Marque aqui o setor que abre assim
          mesmo &mdash; por exemplo o <strong>Delivery</strong> num dia de so jantar.</small>
      </div>
    </div>

    <div class="campo largo" style="border-top:1px solid var(--bd);padding-top:12px;margin-top:10px">
      <label>Quem trabalha neste dia?</label>
      <div style="display:flex;flex-wrap:wrap;gap:10px 18px;margin-top:6px">
        ${ts.map(t => `<label class="check" style="margin:0">
          <input type="checkbox" class="de-origem" value="${esc(t.codigo)}"
            ${(e?.turnos_origem || []).indexOf(t.codigo) >= 0 ? 'checked' : ''}>
          <span>quem e do <strong>${esc(t.codigo)}</strong> &middot; ${esc(t.nome)}
            (${t.hora_inicio.slice(0, 5)} as ${t.hora_fim.slice(0, 5)})</span></label>`).join('')}
      </div>
      <small class="dica">Deixe tudo desmarcado e o sistema escolhe quem trabalha, olhando
        so a cobertura. Marcando, so trabalha neste dia quem tem um desses como
        <strong>turno de sempre</strong> no cadastro &mdash; e assim a casa se divide pelo
        horario de cada um: em 24 e 25 de dezembro o pessoal do jantar, em 31 de dezembro e
        1&ordm; de janeiro o do almoco. Quem tem turno de sempre que voce nao marcou em
        <em>nenhum</em> dia continua livre, como as turmas do Salao.</small>
    </div>

    <div class="campo largo">
      <label class="check" style="margin:0">
        <input type="checkbox" id="de-acordo" ${e?.descanso_acordado ? 'checked' : ''}>
        <span><strong>Descanso de 11h acordado com a equipe</strong></span></label>
      <small class="dica">Marque quando todos entram cedo neste dia, mesmo quem saiu a
        meia-noite na vespera (24 e 31 de dezembro). A falta de descanso nao vira aviso:
        aparece na lista <strong>Excecoes acordadas</strong>, para o RH lancar as horas.</small>
    </div>

    <div class="campo largo">
      <label>Algum setor nao abre neste dia?</label>
      <div style="display:flex;flex-wrap:wrap;gap:10px 18px;margin-top:6px">
        ${SETORES.filter(x => x.unidade_id === unidadeAtual && x.ativo !== false)
          .sort((a, b) => (a.ordem || 0) - (b.ordem || 0))
          .map(x => `<label class="check" style="margin:0">
            <input type="checkbox" class="de-fora" value="${x.id}"
              ${(e?.setores_fora || []).indexOf(x.id) >= 0 ? 'checked' : ''}>
            <span>${esc(x.nome)}</span></label>`).join('')}
      </div>
      <small class="dica">Marque o setor que fica fechado neste dia &mdash; por exemplo o
        <strong>Estoque</strong> e o caixa do <strong>Delivery</strong>, que so funcionam nos
        dias de almoco. Ninguem do setor marcado e escalado, e a cobertura dele nao e cobrada
        nem vira diaria.</small>
    </div>

    </div>
    <div class="campo largo"><label>Observacao</label>
      <input id="de-desc" value="${esc(e?.descricao || '')}" placeholder="ex.: vespera de Natal, so almoco"></div>
    <div id="de-bl-resto2" style="display:${tipo === 'fechado' ? 'none' : ''}">

    <details style="border-top:1px solid var(--bd);padding-top:12px;margin-top:12px"
      ${Object.keys(aj).length ? 'open' : ''}>
      <summary style="cursor:pointer;font-weight:600">Este dia pede outro numero de gente?</summary>
      <small class="dica" style="display:block;margin:8px 0">Em branco vale a cobertura
        normal do dia da semana. Preencha so o cargo que neste dia pede diferente &mdash;
        por exemplo o Cumim no dia de so jantar, que precisa de menos gente que numa sexta
        inteira. Abaixo do minimo abre diaria; acima do maximo o gerador nao escala.</small>
      <div class="tbox"><table><thead><tr>
        <th>Cargo</th><th>Linha da cobertura</th><th style="width:90px">Minimo</th><th style="width:90px">Maximo</th>
      </tr></thead><tbody>
        ${cgs.map(c => rotulosDe(c.id).map(rot => {
          const k = c.id + '|' + rot;
          const a = aj[k] || {};
          const base = COBERTURA.filter(x => x.cargo_id === c.id && (x.rotulo || '') === rot);
          const dica = base.length
            ? `normal: ${Math.min(...base.map(x => x.minimo || 0))}-${Math.max(...base.map(x => x.maximo == null ? 0 : x.maximo))}`
            : '';
          return `<tr>
            <td>${esc(c.nome)}</td>
            <td>${esc(rot || 'Total do dia')} <small class="dica">${esc(dica)}</small></td>
            <td><input class="de-aj" data-cargo="${c.id}" data-rotulo="${esc(rot)}" data-campo="minimo"
                 type="number" min="0" style="width:70px" value="${a.minimo ?? ''}"></td>
            <td><input class="de-aj" data-cargo="${c.id}" data-rotulo="${esc(rot)}" data-campo="maximo"
                 type="number" min="0" style="width:70px" value="${a.maximo ?? ''}"></td>
          </tr>`;
        }).join('')).join('')}
      </tbody></table></div>
    </details>
    </div>
  `, `
    ${e ? `<button class="btn-mini btn-perigo" onclick="excluirEspecial('${e.id}')">Excluir</button>` : '<span></span>'}
    <div style="display:flex;gap:10px">
      <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" onclick="salvarEspecial(${e ? `'${e.id}'` : 'null'})">Salvar</button>
    </div>
  `);
}

function mudarTipoEspecial() {
  const t = document.getElementById('de-tipo').value;
  document.getElementById('de-bl-cedo').style.display = t === 'fecha_cedo' ? '' : 'none';
  document.getElementById('de-bl-unico').style.display = t === 'turno_unico' ? '' : 'none';
  document.getElementById('de-bl-fechado').style.display = t === 'fechado' ? '' : 'none';
  document.getElementById('de-bl-resto').style.display = t === 'fechado' ? 'none' : '';
  document.getElementById('de-bl-resto2').style.display = t === 'fechado' ? 'none' : '';
}

async function salvarEspecial(id) {
  if (!(await garantirSessao())) return;
  const data = document.getElementById('de-data').value;
  const tipo = document.getElementById('de-tipo').value;
  if (!data) { toast('Informe a data.', 'erro'); return; }
  if (tipo === 'fechado') return salvarDiaFechado(id, data);

  const turno_codigo = tipo === 'turno_unico'
    ? document.getElementById('de-turno').value
    : (document.getElementById('de-turno-cedo').value || null);
  const hora_fim = tipo === 'fecha_cedo' ? document.getElementById('de-fim').value : null;
  if (tipo === 'turno_unico' && !turno_codigo) { toast('Escolha o turno unico do dia.', 'erro'); return; }
  if (tipo === 'fecha_cedo' && !hora_fim) { toast('Informe a hora em que todos saem.', 'erro'); return; }

  const marcados = tipo === 'turno_unico'
    ? [...document.querySelectorAll('.de-setor')].filter(x => x.checked).map(x => x.value)
    : [];
  const origem = [...document.querySelectorAll('.de-origem')].filter(x => x.checked).map(x => x.value);
  const foraSet = [...document.querySelectorAll('.de-fora')].filter(x => x.checked).map(x => x.value);

  // numeros proprios do dia: so o que foi preenchido
  const porChave = {};
  [...document.querySelectorAll('.de-aj')].forEach(inp => {
    const v = inp.value.trim();
    if (v === '') return;
    const k = inp.dataset.cargo + '|' + inp.dataset.rotulo;
    porChave[k] = porChave[k] || { cargo_id: inp.dataset.cargo, rotulo: inp.dataset.rotulo };
    porChave[k][inp.dataset.campo] = Number(v);
  });
  const ajustes = Object.values(porChave);
  const ruim = ajustes.find(a => a.minimo != null && a.maximo != null && a.maximo < a.minimo);
  if (ruim) { toast('Tem um cargo com maximo menor que o minimo.', 'erro'); return; }

  const dados = {
    unidade_id: unidadeAtual, data, tipo, turno_codigo, hora_fim: hora_fim || null,
    descricao: document.getElementById('de-desc').value.trim() || null,
    setores_abrem: marcados.length ? marcados : null,
    turnos_origem: origem.length ? origem : null,
    setores_fora: foraSet.length ? foraSet : null,
    ajustes: ajustes.length ? ajustes : null,
    descanso_acordado: !!(document.getElementById('de-acordo') || {}).checked,
  };
  const r = id
    ? await sb.from('escala_dias_especiais').update(dados).eq('id', id).select().single()
    : await sb.from('escala_dias_especiais').insert(dados).select().single();
  if (r.error) {
    toast(/duplicate key/i.test(r.error.message)
      ? 'Ja existe um horario especial nessa data.'
      : 'Nao salvou: ' + r.error.message, 'erro');
    return;
  }
  registrarCadastro('Dia especial', id ? ESPECIAIS.find(x => x.id === id) : null, r.data, '',
    dataBR(r.data.data) + ' ' + (r.data.descricao || ''));
  ESPECIAIS = id ? ESPECIAIS.map(x => x.id === id ? r.data : x) : ESPECIAIS.concat(r.data);
  ESPECIAIS.sort((a, b) => a.data.localeCompare(b.data));
  fecharModal(); pintar(); toast('Salvo.', 'ok');
}

// Unidade fechada: dia sem horario, com todos os setores em "nao abre".
// Vai gravado como "fecha_cedo" sem hora de saida - para o gerador e o
// validador e um dia comum em que nenhum setor abre.
async function salvarDiaFechado(id, data) {
  const todos = SETORES.filter(x => x.unidade_id === unidadeAtual && x.ativo !== false).map(x => x.id);
  const dados = {
    unidade_id: unidadeAtual, data, tipo: 'fecha_cedo', turno_codigo: null, hora_fim: null,
    descricao: document.getElementById('de-desc').value.trim() || 'Unidade fechada',
    setores_abrem: null, turnos_origem: null, setores_fora: todos, ajustes: null,
    descanso_acordado: false,
  };
  const r = id
    ? await sb.from('escala_dias_especiais').update(dados).eq('id', id).select().single()
    : await sb.from('escala_dias_especiais').insert(dados).select().single();
  if (r.error) {
    toast(/duplicate key/i.test(r.error.message)
      ? 'Ja existe um horario especial nessa data.'
      : 'Nao salvou: ' + r.error.message, 'erro');
    return;
  }
  registrarCadastro('Dia especial', id ? ESPECIAIS.find(x => x.id === id) : null, r.data, '',
    dataBR(r.data.data) + ' ' + (r.data.descricao || ''));
  ESPECIAIS = id ? ESPECIAIS.map(x => x.id === id ? r.data : x) : ESPECIAIS.concat(r.data);
  ESPECIAIS.sort((a, b) => a.data.localeCompare(b.data));
  fecharModal(); pintar(); toast('Salvo: unidade fechada em ' + dataBR(data) + '.', 'ok');
}

async function excluirEspecial(id) {
  const e = ESPECIAIS.find(x => x.id === id);
  if (!e || !confirm(`Tirar o horario especial de ${dataBR(e.data)}?`)) return;
  if (!(await garantirSessao())) return;
  const { error } = await sb.from('escala_dias_especiais').delete().eq('id', id);
  if (error) { toast('Nao excluiu: ' + error.message, 'erro'); return; }
  registrar('Dia especial excluido', dataBR(e.data) + ' ' + (e.descricao || ''), { versao: null });
  ESPECIAIS = ESPECIAIS.filter(x => x.id !== id);
  fecharModal(); pintar(); toast('Excluido.', 'ok');
}

function abrirFeriado(id) {
  if (!ehAdmin) return;
  const f = id ? FERIADOS.find(x => x.id === id) : null;
  modal(f ? esc(f.nome) : 'Novo feriado', `
    <div class="campos">
      <div class="campo"><label>Data</label><input type="date" id="h-data" value="${esc(f?.data || '')}"></div>
      <div class="campo"><label>Tipo</label>
        <select id="h-tipo">
          <option value="feriado" ${f?.tipo !== 'facultativo' ? 'selected' : ''}>Feriado</option>
          <option value="facultativo" ${f?.tipo === 'facultativo' ? 'selected' : ''}>Ponto facultativo</option>
        </select></div>
      <div class="campo largo"><label>Nome</label>
        <input id="h-nome" value="${esc(f?.nome || '')}" placeholder="ex.: Aniversario de Manaus"></div>
    </div>
  `, `
    ${f ? `<button class="btn-mini btn-perigo" onclick="excluirFeriado('${f.id}')">Excluir</button>` : '<span></span>'}
    <div style="display:flex;gap:10px">
      <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" onclick="salvarFeriado(${f ? `'${f.id}'` : 'null'})">Salvar</button>
    </div>
  `);
}

async function salvarFeriado(id) {
  if (!(await garantirSessao())) return;
  const data = document.getElementById('h-data').value;
  const nome = document.getElementById('h-nome').value.trim();
  if (!data || !nome) { toast('Informe a data e o nome.', 'erro'); return; }
  const dados = { unidade_id: unidadeAtual, data, nome, tipo: document.getElementById('h-tipo').value };
  const r = id
    ? await sb.from('escala_feriados').update(dados).eq('id', id).select().single()
    : await sb.from('escala_feriados').insert(dados).select().single();
  if (r.error) {
    toast(/duplicate key/i.test(r.error.message) ? 'Ja existe feriado nessa data.' : 'Nao salvou: ' + r.error.message, 'erro');
    return;
  }
  registrarCadastro('Feriado', id ? FERIADOS.find(x => x.id === id) : null, r.data, '',
    dataBR(r.data.data) + ' ' + r.data.nome);
  FERIADOS = id ? FERIADOS.map(x => x.id === id ? r.data : x) : FERIADOS.concat(r.data);
  FERIADOS.sort((a, b) => a.data.localeCompare(b.data));
  fecharModal(); pintar(); toast('Salvo.', 'ok');
}

async function excluirFeriado(id) {
  const f = FERIADOS.find(x => x.id === id);
  if (!f || !confirm(`Excluir o feriado ${dataBR(f.data)} - ${f.nome}?`)) return;
  if (!(await garantirSessao())) return;
  const { error } = await sb.from('escala_feriados').delete().eq('id', id);
  if (error) { toast('Nao excluiu: ' + error.message, 'erro'); return; }
  registrar('Feriado excluido', dataBR(f.data) + ' ' + f.nome, { versao: null });
  FERIADOS = FERIADOS.filter(x => x.id !== id);
  fecharModal(); pintar(); toast('Excluido.', 'ok');
}

// ════════════════════════════════════════════════════════════════
// QUEM COBRE QUEM  (escala_coberturas)
// ════════════════════════════════════════════════════════════════
// Lancamento manual do supervisor: nos dias marcados, a pessoa conta
// no cargo coberto e SAI da contagem do cargo dela. As regras de
// descanso dela continuam valendo normalmente.
//
// Nao confundir com a aba Cobertura, que e a exigencia minima de cada
// cargo por dia da semana.

const MOTIVOS_COBERTURA = [
  ['folga', 'Folga'], ['ferias', 'Ferias'], ['falta', 'Falta'], ['outro', 'Outro'],
];
const DIAS_CURTO = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sab'];

function pessoaDe(id) { return EQUIPE.find(p => p.id === id); }

// as coberturas que interessam a esta unidade: as que acontecem aqui,
// mais as que levam gente daqui para outra unidade
function coberturasDaUnidade() {
  return (QUEM_COBRE || []).filter(c =>
    c.unidade_id === unidadeAtual || pessoaDe(c.funcionario_id)?.unidade_id === unidadeAtual);
}

function nomeUnidade(id) {
  return APELIDO_UNIDADE[id] || (UNIDADES.find(u => u.id === id) || {}).nome || '?';
}

function textoDosDias(c) {
  if (!c.dias_semana || !c.dias_semana.length) return 'todos os dias';
  return c.dias_semana.slice().sort((a, b) => a - b).map(d => DIAS_CURTO[d]).join(', ');
}

function telaQuemCobre() {
  const lista = coberturasDaUnidade()
    .sort((a, b) => a.data_inicio.localeCompare(b.data_inicio));

  const linhas = lista.map(c => {
    const p = pessoaDe(c.funcionario_id);
    const cargo = CARGOS.find(x => x.id === c.cargo_id);
    const coberto = c.coberto_id ? pessoaDe(c.coberto_id) : null;
    const fora = p && p.unidade_id !== c.unidade_id;
    return `<tr class="${c.ativo === false ? 'desl' : ''}">
      <td><strong>${esc(p ? nomeExibido(p.nome) : '?')}</strong>
        <span class="sub2">${esc(cargoDe(p?.cargo_id)?.nome || '')}</span></td>
      <td>${esc(cargo?.nome || '(cargo apagado)')}
        ${coberto ? `<span class="sub2">no lugar de ${esc(nomeExibido(coberto.nome))}</span>` : ''}</td>
      <td>${esc(nomeUnidade(c.unidade_id))}
        ${fora ? `<span class="tag t-av">outra unidade</span>
          <span class="sub2">${c.prioridade === 'quando_der' ? 'quando der' : 'sempre'}</span>` : ''}</td>
      <td>${c.data_fim === SEM_FIM ? 'desde ' + dataBR(c.data_inicio) + ', sem data para acabar'
            : dataBR(c.data_inicio) + ' a ' + dataBR(c.data_fim)}
        <span class="sub2">${c.nas_folgas && coberto
          ? 'nas folgas de ' + esc(nomeExibido(coberto.nome))
            + (c.dias_semana && c.dias_semana.length ? ' (' + esc(textoDosDias(c)) + ')' : '')
          : esc(textoDosDias(c))}</span></td>
      <td>${esc(c.turno || 'qualquer turno')}</td>
      <td>${esc((MOTIVOS_COBERTURA.find(m => m[0] === c.motivo) || [,'-'])[1])}</td>
      <td style="text-align:right">${ehAdmin
        ? `<button class="btn-mini" onclick="abrirQuemCobre('${c.id}')">Editar</button>` : ''}</td>
    </tr>`;
  }).join('');

  return `
    <div class="linha-tit">
      <h2 class="disp">Quem cobre quem</h2>
      ${ehAdmin ? '<button class="btn-pri" onclick="abrirQuemCobre()">+ Nova cobertura</button>' : ''}
    </div>
    <div class="sub">Nos dias marcados a pessoa conta no cargo coberto e sai da contagem do cargo dela.
      As regras de descanso dela continuam valendo. Cargo marcado como "nao pode cobrir" na tela de
      Cargos nao aparece aqui - e o caso do garcom, que ganha comissao sobre as proprias vendas.</div>
    ${lista.length ? `<div class="tbox"><table>
      <thead><tr><th>Quem cobre</th><th>Cobre o cargo</th><th>Onde</th>
        <th>Quando</th><th>Turno</th><th>Motivo</th><th></th></tr></thead>
      <tbody>${linhas}</tbody></table></div>`
      : '<div class="vazio">Nenhuma cobertura lancada.</div>'}`;
}

// quem pode ser escalado para cobrir: gente ativa cujo cargo deixa cobrir
function candidatosACobrir() {
  return EQUIPE.filter(p => p.status !== 'desligado' && p.tipo_contrato !== 'diarista'
      && cargoDe(p.cargo_id)?.pode_cobrir !== false)
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

function abrirQuemCobre(id) {
  if (!ehAdmin) return;
  const c = id ? QUEM_COBRE.find(x => x.id === id) : null;
  const hoje = new Date().toISOString().slice(0, 10);
  const gente = candidatosACobrir();
  const marcados = new Set(c?.dias_semana || []);
  const trab = turnosParaCobrir(c?.unidade_id || unidadeAtual);

  modal(c ? 'Quem cobre quem' : 'Nova: quem cobre quem', `
    <div class="campos">
      <div class="campo largo"><label>Quem cobre</label>
        <select id="qc-quem">${gente.map(p => `<option value="${p.id}"
          ${c?.funcionario_id === p.id ? 'selected' : ''}>${esc(nomeExibido(p.nome))}
          &mdash; ${esc(cargoDe(p.cargo_id)?.nome || '')} (${esc(nomeUnidade(p.unidade_id))})</option>`).join('')}</select></div>

      <div class="campo"><label>Unidade onde vai cobrir</label>
        <select id="qc-uni" onchange="recarregarCargosDaCobertura()">
          ${UNIDADES.map(u => `<option value="${u.id}"
            ${(c?.unidade_id || unidadeAtual) === u.id ? 'selected' : ''}>${esc(nomeUnidade(u.id))}</option>`).join('')}
        </select></div>
      <div class="campo"><label>Cargo coberto</label>
        <select id="qc-cargo">${cargosParaCobrir(c?.unidade_id || unidadeAtual, c?.cargo_id)}</select></div>

      <div class="campo largo"><label>No lugar de quem (opcional)</label>
        <select id="qc-coberto"><option value="">-- so o cargo, sem nomear pessoa --</option>
          ${EQUIPE.filter(p => p.status !== 'desligado').map(p => `<option value="${p.id}"
            ${c?.coberto_id === p.id ? 'selected' : ''}>${esc(nomeExibido(p.nome))}
            &mdash; ${esc(cargoDe(p.cargo_id)?.nome || '')}</option>`).join('')}</select></div>

      <div class="campo"><label>De</label>
        <input type="date" id="qc-de" value="${c?.data_inicio || hoje}"></div>
      <div class="campo"><label>Ate</label>
        <input type="date" id="qc-ate" value="${c && c.data_fim !== SEM_FIM ? c.data_fim : hoje}"
          ${c?.data_fim === SEM_FIM ? 'disabled' : ''}>
        <label class="check" style="margin-top:4px;font-size:14px;text-transform:none;letter-spacing:0;font-weight:400">
          <input type="checkbox" id="qc-semfim" ${c?.data_fim === SEM_FIM ? 'checked' : ''}
            onchange="document.getElementById('qc-ate').disabled = this.checked">
          <span>Sem data para acabar</span></label></div>

      <div class="campo largo"><label>Em quais dias da semana</label>
        <div style="display:flex;flex-wrap:wrap;gap:12px;padding-top:4px">
          ${DIAS_CURTO.map((d, i) => `<label class="check" style="font-size:15px">
            <input type="checkbox" class="qc-dia" value="${i}" ${marcados.has(i) ? 'checked' : ''}>
            <span>${d}</span></label>`).join('')}
        </div>
        <span class="sub2">Marque so os dias em que a cobertura acontece de verdade.
          No dia marcado a pessoa sai do cargo dela - se marcar todos, o cargo dela
          fica descoberto todos os dias. Nenhum marcado = todos os dias do periodo.</span></div>

      <div class="campo largo"><label>Quando cobre</label>
        <select id="qc-quando">
          <option value="dias" ${c?.nas_folgas ? '' : 'selected'}>Nos dias da semana marcados acima</option>
          <option value="folgas" ${c?.nas_folgas ? 'selected' : ''}>Nas folgas de quem e coberto (escolha a pessoa em "No lugar de quem")</option>
        </select>
        <span class="sub2">"Nas folgas" segue a escala de quem e coberto: se a folga dela muda, a
          cobertura muda junto. Dias da semana marcados acima limitam ainda mais.</span></div>

      <div class="campo largo"><label>Quando a pessoa e de OUTRA unidade</label>
        <select id="qc-prio">
          <option value="sempre" ${c?.prioridade === 'quando_der' ? '' : 'selected'}>Sempre - a unidade dela se ajeita sem ela nesses dias</option>
          <option value="quando_der" ${c?.prioridade === 'quando_der' ? 'selected' : ''}>Quando der - a unidade dela vem primeiro; o que faltar vira diaria aqui</option>
        </select>
        <span class="sub2">Na escala da unidade dela, esses dias aparecem com o codigo de
          "trabalho em outra unidade" (ex.: P10). O sistema cria o codigo sozinho.</span></div>

      <div class="campo"><label>Turno</label>
        <select id="qc-turno"><option value="">Qualquer turno que sirva</option>
          ${trab.map(t => `<option value="${esc(t.codigo)}" ${c?.turno === t.codigo ? 'selected' : ''}>
            ${esc(t.codigo)} &mdash; ${esc(t.nome)}</option>`).join('')}</select></div>
      <div class="campo"><label>Motivo</label>
        <select id="qc-motivo">${MOTIVOS_COBERTURA.map(([v, r]) => `<option value="${v}"
          ${(c?.motivo || 'folga') === v ? 'selected' : ''}>${r}</option>`).join('')}</select></div>

      <div class="campo largo"><label>Observacao</label>
        <input id="qc-obs" value="${esc(c?.observacao || '')}"></div>
      <div class="campo largo"><label class="check">
        <input type="checkbox" id="qc-ativo" ${c?.ativo !== false ? 'checked' : ''}>
        <span>Cobertura em vigor</span></label></div>
    </div>
  `, `
    ${c ? `<button class="btn-mini btn-perigo" onclick="excluirQuemCobre('${c.id}')">Excluir</button>` : '<span></span>'}
    <div style="display:flex;gap:10px">
      <button class="btn-sec" onclick="fecharModal()">Cancelar</button>
      <button class="btn-pri" onclick="salvarQuemCobre(${c ? `'${c.id}'` : 'null'})">Salvar</button>
    </div>
  `);
}

function cargosParaCobrir(unidadeId, escolhido) {
  const setores = SETORES.filter(s => s.unidade_id === unidadeId).map(s => s.id);
  return CARGOS.filter(c => setores.includes(c.setor_id))
    .map(c => `<option value="${c.id}" ${escolhido === c.id ? 'selected' : ''}>
      ${esc(setorDe(c.setor_id)?.nome || '')} &rsaquo; ${esc(c.nome)}</option>`).join('');
}

// turnos de trabalho da unidade onde a cobertura acontece (o codigo de
// "trabalho em outra unidade" nao serve para cobrir posto)
function turnosParaCobrir(unidadeId) {
  return TURNOS.filter(t => t.unidade_id === unidadeId && t.trabalha && !t.outra_unidade_id);
}

function recarregarCargosDaCobertura() {
  const u = document.getElementById('qc-uni').value;
  document.getElementById('qc-cargo').innerHTML = cargosParaCobrir(u, null);
  document.getElementById('qc-turno').innerHTML = '<option value="">Qualquer turno que sirva</option>'
    + turnosParaCobrir(u).map(t => `<option value="${esc(t.codigo)}">${esc(t.codigo)} &mdash; ${esc(t.nome)}</option>`).join('');
}

// Cobertura entre unidades: a escala da casa da pessoa precisa de um
// codigo que diga "hoje ela esta na outra unidade". Se ainda nao existe,
// cria - com o horario do turno escolhido na cobertura.
async function garantirCodigoOutraUnidade(casa, destino, turnoCod) {
  if (TURNOS.some(t => t.unidade_id === casa && t.outra_unidade_id === destino)) return true;
  const base = TURNOS.find(t => t.unidade_id === destino && t.codigo === turnoCod);
  const apelido = nomeUnidade(destino);
  // o codigo que a equipe ja usa para cada unidade; as outras saem do
  // nome ("Parque 10" -> P10)
  const CODIGO_DA_UNIDADE = {
    'e031eced-0652-4af0-ad2a-13b65a29f814': 'TDB',   // Centro = Tambaqui de Banda
    '6696a0dc-71f9-4a98-bdb4-42d9dd989cb1': 'P10',
  };
  const palavras = apelido.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  let cod = CODIGO_DA_UNIDADE[destino]
    || palavras.map(w => /\d/.test(w) ? w : w[0]).join('').slice(0, 4);
  if (cod.length < 2) cod = (palavras[0] || 'OU').slice(0, 2);
  const usados = new Set(TURNOS.filter(t => t.unidade_id === casa).map(t => t.codigo));
  for (let i = 2; usados.has(cod); i++) cod = cod.slice(0, 3) + i;
  const dados = {
    unidade_id: casa, codigo: cod, nome: 'No ' + apelido, trabalha: true,
    hora_inicio: base ? base.hora_inicio : '08:00', hora_fim: base ? base.hora_fim : '17:00',
    intervalo_min: base ? base.intervalo_min : 60, tipo_escala: null,
    outra_unidade_id: destino, cor: '#7a5cc2', ativo: true,
    ordem: Math.max(0, ...TURNOS.map(x => x.ordem || 0)) + 1,
  };
  const r = await sb.from('escala_turnos').insert(dados).select().single();
  if (r.error) { toast('Nao criou o codigo da outra unidade: ' + r.error.message, 'erro'); return false; }
  TURNOS.push(r.data);
  toast(`Criei o codigo ${cod} (${dados.nome}) na escala de ${nomeUnidade(casa)}.`, 'ok');
  return true;
}

async function salvarQuemCobre(id) {
  if (!(await garantirSessao())) return;
  const de = document.getElementById('qc-de').value;
  // "sem data para acabar" grava uma data bem longe: todas as contas de
  // periodo (de <= dia <= ate) continuam valendo sem caso especial
  const ate = document.getElementById('qc-semfim')?.checked ? SEM_FIM : document.getElementById('qc-ate').value;
  if (!de || !ate) { toast('Preencha o periodo.', 'erro'); return; }
  if (ate < de) { toast('A data final e antes da inicial.', 'erro'); return; }

  const quem = document.getElementById('qc-quem').value;
  const cargoId = document.getElementById('qc-cargo').value;
  if (!quem || !cargoId) { toast('Escolha quem cobre e o cargo coberto.', 'erro'); return; }

  const p = pessoaDe(quem);
  if (cargoDe(p?.cargo_id)?.pode_cobrir === false) {
    toast(`${cargoDe(p.cargo_id).nome} nao pode cobrir outro cargo.`, 'erro'); return;
  }
  const dias = [...document.querySelectorAll('.qc-dia')].filter(i => i.checked).map(i => Number(i.value));
  const destino = document.getElementById('qc-uni').value;
  const nasFolgas = document.getElementById('qc-quando').value === 'folgas';
  const cobertoId = document.getElementById('qc-coberto').value || null;
  // Mesmo cargo so faz sentido "nas folgas" de uma pessoa: o dia dela fica
  // amarrado a folga da outra (a Elinara nas folgas da Maria de Fatima,
  // 21/12/2026). Fora disso ela ja conta no cargo e a cobertura nao muda nada.
  if (p?.cargo_id === cargoId && !(nasFolgas && cobertoId)) {
    toast('Essa pessoa ja e desse cargo. Para ela cobrir as folgas de alguem do mesmo cargo,'
      + ' escolha "Nas folgas de quem e coberto" e a pessoa em "No lugar de quem".', 'erro'); return;
  }
  const turnoCob = document.getElementById('qc-turno').value || null;
  if (cobertoId && cobertoId === quem) {
    toast('"Quem cobre" e "No lugar de quem" estao com a mesma pessoa.', 'erro'); return;
  }
  if (nasFolgas && !cobertoId) {
    toast('Para cobrir "nas folgas", escolha a pessoa em "No lugar de quem".', 'erro'); return;
  }
  const deFora = p && p.unidade_id !== destino;
  if (deFora && !turnoCob) {
    toast('Cobertura em outra unidade precisa do turno em que ela trabalha la.', 'erro'); return;
  }
  const dados = {
    unidade_id: document.getElementById('qc-uni').value,
    funcionario_id: quem,
    cargo_id: cargoId,
    coberto_id: cobertoId,
    nas_folgas: nasFolgas,
    prioridade: document.getElementById('qc-prio').value,
    data_inicio: de, data_fim: ate,
    dias_semana: dias.length ? dias : null,
    turno: turnoCob,
    motivo: document.getElementById('qc-motivo').value,
    observacao: document.getElementById('qc-obs').value.trim() || null,
    ativo: document.getElementById('qc-ativo').checked,
  };
  const r = id
    ? await sb.from('escala_coberturas').update(dados).eq('id', id).select().single()
    : await sb.from('escala_coberturas').insert(dados).select().single();
  if (r.error) { toast('Nao salvou: ' + r.error.message, 'erro'); return; }
  registrarCadastro('Quem cobre quem', id ? QUEM_COBRE.find(x => x.id === id) : null, r.data, '',
    String(nomeDoId(r.data.funcionario_id)));
  QUEM_COBRE = id ? QUEM_COBRE.map(x => x.id === id ? r.data : x) : QUEM_COBRE.concat(r.data);
  fecharModal();
  if (deFora) await garantirCodigoOutraUnidade(p.unidade_id, destino, turnoCob);
  if (typeof carregarDeFora === 'function' && gradeIni) await carregarDeFora();
  if (typeof revalidar === 'function') revalidar();
  pintar(); if (!deFora) toast('Salvo.', 'ok');
}

async function excluirQuemCobre(id) {
  const c = QUEM_COBRE.find(x => x.id === id);
  if (!c) return;
  const p = pessoaDe(c.funcionario_id);
  if (!confirm(`Excluir a cobertura de ${p ? p.nome : '?'} ${c.data_fim === SEM_FIM
    ? 'desde ' + dataBR(c.data_inicio) : 'de ' + dataBR(c.data_inicio) + ' a ' + dataBR(c.data_fim)}?`)) return;
  if (!(await garantirSessao())) return;
  const { error } = await sb.from('escala_coberturas').delete().eq('id', id);
  if (error) { toast('Nao excluiu: ' + error.message, 'erro'); return; }
  registrar('Quem cobre quem excluido', (p ? p.nome : '?') + ': de ' + dataBR(c.data_inicio)
    + (c.data_fim === SEM_FIM ? '' : ' a ' + dataBR(c.data_fim)), { versao: null });
  QUEM_COBRE = QUEM_COBRE.filter(x => x.id !== id);
  fecharModal();
  if (typeof carregarDeFora === 'function' && gradeIni) await carregarDeFora();
  if (typeof revalidar === 'function') revalidar();
  pintar(); toast('Excluido.', 'ok');
}

// ════════════════════════════════════════════════════════════════
// CONFIGURACOES
// ════════════════════════════════════════════════════════════════
// Por enquanto so o tamanho da escala. A escala nao e presa ao mes
// civil: ela e uma janela que comeca num domingo e dura N semanas,
// entao pode comecar em dezembro e terminar em janeiro.

function configDaUnidade() {
  return (CONFIG_ESCALA || []).find(c => c.unidade_id === unidadeAtual) || null;
}

function telaConfig() {
  const c = configDaUnidade();
  const sem = Number(c?.semanas_padrao) || 4;
  const uni = esc(APELIDO_UNIDADE[unidadeAtual] || (UNIDADES.find(u => u.id === unidadeAtual) || {}).nome || '');
  return `
    <div class="linha-tit"><h2 class="disp">Configuracoes &middot; ${uni}</h2></div>
    <div class="tbox" style="padding:18px;max-width:720px">
      <div class="campos">
        <div class="campo"><label>De quantas semanas e cada escala</label>
          <input type="number" min="1" max="12" id="cfg-semanas" value="${sem}"
            ${ehAdmin ? '' : 'disabled'}></div>
      </div>
      <p class="sub">A escala comeca sempre num domingo e vai por semanas inteiras.
        Com ${sem} semana${sem > 1 ? 's' : ''} ela cobre ${sem * 7} dias e pode atravessar
        a virada do mes - uma escala de 13/12 a 09/01, por exemplo.
        Este numero e so a sugestao: na hora de criar cada escala da para mudar.</p>
      ${ehAdmin ? `<div style="margin-top:14px">
        <button class="btn-pri" onclick="salvarConfig()">Salvar</button></div>` : ''}
    </div>
    ${telaEditores(c, uni)}`;
}

// Quem pode editar a escala desta unidade. So o administrador do sistema
// marca; quem esta marcado pode tudo na escala da unidade (grade, gerar,
// equipe, cargos, coberturas), menos esta lista.
function telaEditores(c, uni) {
  const marcados = (c && c.editores) || [];
  if (!ehDono) {
    return ehAdmin ? `<p class="sub" style="margin-top:14px">Voce pode editar a escala de ${uni}.</p>` : '';
  }
  const gente = (PERFIS || []).filter(p => p.ativo !== false && !p.is_admin);
  return `
    <div class="tbox" style="padding:18px;max-width:720px;margin-top:16px">
      <h3 style="margin:0 0 4px">Quem pode editar a escala de ${uni}</h3>
      <p class="sub" style="margin:0 0 12px">Quem nao esta marcado so ve a escala. Quem esta
        marcado pode mexer em tudo da escala desta unidade: grade, gerar, equipe, cargos e
        coberturas. O login tambem precisa ter "Escala" liberado na tela de Usuarios do
        financeiro, senao nem entra.</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:6px 16px">
        ${gente.map(p => `<label class="check"><input type="checkbox" class="cfg-ed" value="${esc(p.id)}"
            ${marcados.indexOf(p.id) >= 0 ? 'checked' : ''}>
          <span>${esc(p.nome || p.email)}<span class="sub2">${esc(p.email || '')}</span></span></label>`).join('')}
      </div>
      <div style="margin-top:14px"><button class="btn-pri" onclick="salvarEditores()">Salvar quem edita</button></div>
    </div>`;
}

async function salvarEditores() {
  if (!ehDono || !(await garantirSessao())) return;
  const ids = [...document.querySelectorAll('.cfg-ed')].filter(i => i.checked).map(i => i.value);
  const c = configDaUnidade();
  const { data, error } = await sb.from('escala_config')
    .upsert({ unidade_id: unidadeAtual, semanas_padrao: Number(c?.semanas_padrao) || 4,
              editores: ids, atualizado_em: new Date().toISOString() },
            { onConflict: 'unidade_id' })
    .select().single();
  if (error) { toast('Nao salvou: ' + error.message, 'erro'); return; }
  const nomeP = id => ((PERFIS || []).find(x => x.id === id) || {}).nome || id;
  const eram = (c && c.editores) || [];
  const entrou = ids.filter(x => eram.indexOf(x) < 0).map(nomeP);
  const saiu = eram.filter(x => ids.indexOf(x) < 0).map(nomeP);
  if (entrou.length || saiu.length) {
    registrar('Quem edita alterado', [entrou.length ? 'pode editar: ' + entrou.join(', ') : '',
      saiu.length ? 'deixou de editar: ' + saiu.join(', ') : ''].filter(Boolean).join('; '), { versao: null });
  }
  CONFIG_ESCALA = (CONFIG_ESCALA || []).filter(x => x.unidade_id !== unidadeAtual).concat(data);
  atualizarPermissao();
  pintar(); toast(`Salvo: ${ids.length} pessoa(s) podem editar.`, 'ok');
}

async function salvarConfig() {
  if (!(await garantirSessao())) return;
  const sem = Math.max(1, Math.min(12, Number(document.getElementById('cfg-semanas').value) || 4));
  const { data, error } = await sb.from('escala_config')
    .upsert({ unidade_id: unidadeAtual, semanas_padrao: sem, atualizado_em: new Date().toISOString() },
            { onConflict: 'unidade_id' })
    .select().single();
  if (error) { toast('Nao salvou: ' + error.message, 'erro'); return; }
  const eraSem = Number((configDaUnidade() || {}).semanas_padrao) || 4;
  if (eraSem !== sem) registrar('Configuracoes alteradas', `semanas de cada escala: ${eraSem} -> ${sem}`, { versao: null });
  CONFIG_ESCALA = (CONFIG_ESCALA || []).filter(x => x.unidade_id !== unidadeAtual).concat(data);
  atualizarPermissao();
  pintar(); toast('Salvo.', 'ok');
}

// ── modal ───────────────────────────────────────────────────────
function modal(titulo, conteudo, rodape) {
  document.getElementById('modal-titulo').innerHTML = titulo;
  document.getElementById('modal-conteudo').innerHTML = conteudo;
  document.getElementById('modal-rodape').innerHTML = rodape;
  document.getElementById('fundo').classList.add('aberto');
}
function fecharModal() { document.getElementById('fundo').classList.remove('aberto'); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') fecharModal(); });
