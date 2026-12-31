/* ===================================================================
   AJUSTE FINO DOS DESCANSOS - Tambaqui de Banda
   -------------------------------------------------------------------
   Depois que o gerador monta a escala (ou quando o gestor pede pelo
   painel), procura TROCAS DE HORARIO NO MESMO DIA entre duas pessoas
   do mesmo cargo que tiram avisos de descanso:
     - regra 6: menos de 11h entre uma jornada e a outra
     - regra 7: menos de 35h em volta da folga unica

   Foi o que se fez a mao em jan/2027 (23/12/2026): o Andy entra as 10h
   e o Diego as 12h num dia, e no outro o contrario - o aviso some e
   nada mais muda.

   Para nao mexer no que esta dando certo, uma troca so vale se:
     - as duas pessoas ja trabalham naquele dia (ninguem ganha nem perde
       folga, e cada horario fica com a mesma quantidade de gente);
     - sao do mesmo cargo e os dois horarios sao turnos normais da casa;
     - o dia nao foi marcado a mao, nao tem cadeado e o setor nao esta
       aprovado;
     - nao aparece NENHUM aviso ou erro novo, as diarias nao sobem e o
       total de avisos cai;
     - ninguem fica mais desequilibrado entre um horario e outro do que
       ja estava (tolerancia de 2, a mesma do gerador).
   Quando uma troca sozinha tira um aviso mas cria outro na mesma
   pessoa, tenta uma segunda troca perto para fechar a conta (o Andy e o
   Diego precisaram de 2 dias seguidos). Mais que isso nao: ai ja e
   refazer a escala, e isso e o gerador.

   Nao grava nada: devolve a lista de trocas. Quem chama decide.
   =================================================================== */

const POL_REGRAS = new Set([6, 7]);
const POL_TOLERANCIA = 2;                  // diferenca aceita entre os dois horarios

function polDatas(texto) {
  return [...String(texto || '').matchAll(/(\d\d)\/(\d\d)\/(\d{4})/g)]
    .map(m => `${m[3]}-${m[2]}-${m[1]}`);
}

function polChave(a) {
  // aviso de pessoa: regra + pessoa + dia. Aviso sem pessoa (gente no
  // dia): o texto junto, porque ele muda quando a conta muda.
  return a.regra + '|' + (a.pessoa_id || '') + '|' + a.data + (a.pessoa_id ? '' : '|' + a.texto);
}

function polNota(grade) {
  const d = diagnosticar(grade);
  return {
    erros: d.erros.length,
    diarias: d.diarias.reduce((a, x) => a + x.faltam, 0),
    avisos: d.avisos,
    chaves: new Set(d.avisos.map(polChave)),
  };
}

// melhor que a base, sem estragar nada
function polMelhor(n, base) {
  return n.erros <= base.erros && n.diarias <= base.diarias
    && n.avisos.length < base.avisos.length
    && [...n.chaves].every(k => base.chaves.has(k));
}

// opcoes: { segundos, andamento(texto) }
async function polirAvisos(grade, pode, opcoes) {
  const opc = opcoes || {};
  const limite = Date.now() + (opc.segundos || 60) * 1000;
  const ini = inicioDaEscala(), fim = ultimoDia();
  const datas = Regras.listaDeDatas(ini, fim);
  const normais = new Set(TURNOS
    .filter(t => t.unidade_id === unidadeAtual && t.trabalha && !t.especial && !t.outra_unidade_id)
    .map(t => t.codigo));
  const equipe = equipeDaJanela();
  const porId = {};
  equipe.forEach(p => { porId[p.id] = p; });

  const G = Object.assign({}, grade);
  const troca = s => { const x = G[s.ka]; G[s.ka] = G[s.kb]; G[s.kb] = x; };
  let base = polNota(G);
  const antes = base.avisos.length;
  const feitas = [];
  let contas = 0;
  const respira = async () => {
    if (++contas % 15 === 0) await new Promise(r => setTimeout(r, 0));
  };

  // as trocas possiveis para uma pessoa num dia
  const candidatos = (pid, iso) => {
    const p = porId[pid];
    if (!p || iso < ini || iso > fim) return [];
    const ka = pid + '|' + iso, ca = G[ka];
    if (!normais.has(ca) || !pode(ka)) return [];
    return equipe.filter(q => q.id !== pid && q.cargo_id === p.cargo_id).map(q => {
      const kb = q.id + '|' + iso, cb = G[kb];
      if (!normais.has(cb) || cb === ca || !pode(kb)) return null;
      return { ka, kb, pa: pid, pb: q.id, iso, ca, cb };
    }).filter(Boolean);
  };

  // ninguem fica mais torto entre os dois horarios trocados (com as
  // trocas ja aplicadas em G)
  const conta = (pid, cod) => datas.reduce((n, iso) => n + (G[pid + '|' + iso] === cod ? 1 : 0), 0);
  const equilibrado = mov => {
    const delta = {};                       // pid -> cod -> quanto mudou
    const pares = [];
    mov.forEach(s => {
      [[s.pa, s.ca, s.cb], [s.pb, s.cb, s.ca]].forEach(([pid, saiu, entrou]) => {
        const d = delta[pid] = delta[pid] || {};
        d[saiu] = (d[saiu] || 0) - 1;
        d[entrou] = (d[entrou] || 0) + 1;
        pares.push([pid, saiu, entrou]);
      });
    });
    return pares.every(([pid, c1, c2]) => {
      const n1 = conta(pid, c1), n2 = conta(pid, c2);
      const d = delta[pid];
      const v1 = n1 - (d[c1] || 0), v2 = n2 - (d[c2] || 0);
      return Math.abs(n1 - n2) <= Math.max(Math.abs(v1 - v2), POL_TOLERANCIA);
    });
  };

  const procura = async alvo => {
    for (const iso of polDatas(alvo.texto)) {
      for (const s1 of candidatos(alvo.pessoa_id, iso)) {
        if (Date.now() > limite) return null;
        troca(s1);
        const n1 = polNota(G);
        await respira();
        if (polMelhor(n1, base) && equilibrado([s1])) { troca(s1); return [s1]; }
        // tirou um aviso mas criou outro nas mesmas duas pessoas: tenta
        // uma segunda troca para fechar
        const novos = n1.avisos.filter(a => !base.chaves.has(polChave(a)));
        if (n1.erros <= base.erros && n1.diarias <= base.diarias && novos.length
            && novos.length <= 2
            && novos.every(a => POL_REGRAS.has(a.regra) && (a.pessoa_id === s1.pa || a.pessoa_id === s1.pb))) {
          for (const nv of novos) {
            for (const iso2 of polDatas(nv.texto)) {
              for (const s2 of candidatos(nv.pessoa_id, iso2)) {
                if (s2.ka === s1.ka || s2.ka === s1.kb || s2.kb === s1.ka || s2.kb === s1.kb) continue;
                if (Date.now() > limite) { troca(s1); return null; }
                troca(s2);
                const n2 = polNota(G);
                await respira();
                const ok = polMelhor(n2, base) && equilibrado([s1, s2]);
                troca(s2);
                if (ok) { troca(s1); return [s1, s2]; }
              }
            }
          }
        }
        troca(s1);
      }
    }
    return null;
  };

  const semSaida = new Set();               // aviso que ja se tentou e nao tem troca
  let mexeu = true;
  while (mexeu && Date.now() < limite) {
    mexeu = false;
    const alvos = base.avisos.filter(a => POL_REGRAS.has(a.regra) && porId[a.pessoa_id]
                                       && !semSaida.has(polChave(a)));
    for (const a of alvos) {
      if (opc.andamento) opc.andamento(`${feitas.length} troca(s) achada(s), olhando ${nomeExibido(porId[a.pessoa_id].nome)}...`);
      const mov = await procura(a);
      if (Date.now() > limite) break;
      if (!mov) { semSaida.add(polChave(a)); continue; }
      mov.forEach(troca);
      feitas.push(...mov);
      base = polNota(G);
      // a grade mudou: o que nao tinha saida pode ter agora (o Andy so
      // equilibra 10 e 11 depois que 05 e 06 viraram)
      semSaida.clear();
      mexeu = true;
      break;                                // com a grade nova, recomeca a lista
    }
  }

  return {
    trocas: feitas.map(s => Object.assign({}, s, {
      nomeA: nomeExibido((porId[s.pa] || {}).nome || '?'),
      nomeB: nomeExibido((porId[s.pb] || {}).nome || '?'),
      cargo: ((cargoDe((porId[s.pa] || {}).cargo_id) || {}).nome) || '',
    })),
    antes, depois: base.avisos.length, dias: G,
    acabouTempo: Date.now() >= limite,
  };
}

// ---------------------------------------------------------------
// Botao do painel: procura na grade que esta gravada
// ---------------------------------------------------------------
let POLIMENTO = null;

async function abrirPolimento() {
  if (!podeSugerir()) return;
  const ini = inicioDaEscala();
  const setorDaPessoa = {};
  equipeDaJanela().forEach(p => { setorDaPessoa[p.id] = (cargoDe(p.cargo_id) || {}).setor_id; });
  // nao mexe no que o gestor decidiu: marcado a mao, cadeado, setor aprovado
  const pode = k => {
    const corte = k.lastIndexOf('|');
    const pid = k.slice(0, corte), iso = k.slice(corte + 1);
    return iso >= ini && !MANUAIS.has(k) && !TRAVADOS.has(k)
      && !(setorDaPessoa[pid] && aprovacaoDe(setorDaPessoa[pid]));
  };
  POLIMENTO = { versao: gradeVersao.id, procurando: true, r: null };
  modal('Ajuste fino dos descansos', `
    <div class="sub">Procurando trocas de horario <strong>no mesmo dia</strong> entre colegas do
      mesmo cargo que tiram avisos de 11h e de 35h. Ninguem ganha nem perde folga.
      Nao mexo no que foi marcado a mao, no que tem cadeado nem em setor aprovado.
      Leva ate 1 minuto e nada e gravado sem voce mandar.</div>
    <div class="sub" id="pol-andamento" style="margin-top:8px">Comecando...</div>`,
    `<button class="btn-sec" onclick="fecharModal()">Fechar</button>`);
  const anda = document.getElementById('pol-andamento');
  const r = await polirAvisos(GRADE, pode, {
    segundos: 60,
    andamento: t => { if (anda) anda.textContent = t; },
  });
  if (!POLIMENTO || POLIMENTO.versao !== (gradeVersao || {}).id) return;
  POLIMENTO.r = r; POLIMENTO.procurando = false;
  POLIMENTO.mudancas = [];
  r.trocas.forEach(s => {
    POLIMENTO.mudancas.push({ k: s.ka, pid: s.pa, iso: s.iso, de: s.ca, para: s.cb });
    POLIMENTO.mudancas.push({ k: s.kb, pid: s.pb, iso: s.iso, de: s.cb, para: s.ca });
  });
  pintarPolimento();
}

function pintarPolimento() {
  const e = POLIMENTO;
  if (!e || !e.r) return;
  const r = e.r;
  const corpo = r.trocas.length
    ? `<div class="sub">Achei <strong>${r.trocas.length} troca(s)</strong>. Os avisos vao de
        <strong>${r.antes}</strong> para <strong>${r.depois}</strong>, sem erro novo, sem diaria a
        mais e sem folga mudando de lugar.${r.acabouTempo ? ' (O tempo acabou: pode haver mais.)' : ''}</div>
      <div class="tbox" style="margin-top:10px"><table>
        <thead><tr><th>Dia</th><th>Cargo</th><th>Troca</th></tr></thead>
        <tbody>${r.trocas.slice().sort((a, b) => a.iso.localeCompare(b.iso)).map(s => `<tr>
          <td>${esc(sugDiaPol(s.iso))}</td><td>${esc(s.cargo)}</td>
          <td><strong>${esc(s.nomeA)}</strong> ${esc(s.ca)} &rarr; ${esc(s.cb)},
              <strong>${esc(s.nomeB)}</strong> ${esc(s.cb)} &rarr; ${esc(s.ca)}</td></tr>`).join('')}
        </tbody></table></div>`
    : `<div class="vazio">Nao achei troca de horario que tire aviso sem criar outro.
        O que sobrou depende de folga, de marcacao a mao ou de gente a mais.</div>`;
  modal('Ajuste fino dos descansos', corpo,
    `<button class="btn-sec" onclick="fecharModal()">Fechar</button>
     ${r.trocas.length ? `<button class="btn-pri" id="pol-ok" onclick="aplicarPolimento()">Aplicar as trocas</button>` : ''}`);
}

function sugDiaPol(iso) {
  return (typeof sugDia === 'function') ? sugDia(iso) : dataBR(iso).slice(0, 5);
}

async function aplicarPolimento() {
  const e = POLIMENTO;
  if (!e || !e.mudancas || e.aplicando) return;
  if (!gradeVersao || e.versao !== gradeVersao.id || e.mudancas.some(x => GRADE[x.k] !== x.de)) {
    toast('A grade mudou depois da procura. Procure de novo.', 'aviso');
    return;
  }
  e.aplicando = true;
  const btn = document.getElementById('pol-ok');
  if (btn) { btn.disabled = true; btn.textContent = 'Gravando...'; }
  try {
    if (!(await garantirSessao())) return;
    if (!(await guardarCopia('antes do ajuste fino dos descansos'))) return;
    const agora = new Date().toISOString();
    const linhas = e.mudancas.map(x => ({
      versao_id: gradeVersao.id, funcionario_id: x.pid, data: x.iso, codigo: x.para,
      origem: 'manual', atualizado_em: agora,      // o gestor mandou aplicar
    }));
    const { error } = await sb.from('escala_dias')
      .upsert(comQuem(linhas), { onConflict: 'versao_id,funcionario_id,data' });
    if (error) { toast('Nao gravou: ' + error.message, 'erro'); return; }
    registrar('Ajuste fino dos descansos aplicado', descreverMudancas(e.mudancas));
    POLIMENTO = null;
    fecharModal();
    toast(`${linhas.length / 2} troca(s) aplicada(s). A copia de antes ficou em Copias.`, 'ok');
    recarregarGrade();
  } finally {
    if (POLIMENTO === e) {
      e.aplicando = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Aplicar as trocas'; }
    }
  }
}
