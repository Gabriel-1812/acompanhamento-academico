// =============================================================
// Painel acadêmico: lê o dados.json e monta as duas abas.
//
// Sem conexão: lê o dados.json do próprio site (só leitura).
// Conectado ao GitHub (engrenagem ⚙): lê e grava o dados.json
// pela API do GitHub; cada clique num evento vira um commit.
// =============================================================

// ---------- Constantes ----------
const DIAS_SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const ROTULO_TIPO = {
    aula: "Aula",
    prova: "Prova",
    atividade: "Atividade",
    projeto: "Projeto",
};

const ROTULO_STATUS = {
    pendente: "Pendente",
    fui: "Presente",
    faltei: "Faltei",
    entregue: "Entregue",
};

const ICONE_STATUS = {
    pendente: "○",
    fui: "✓",
    faltei: "✗",
    entregue: "✓",
};

// Ordem dos status a cada clique
const CICLO_AULA = ["pendente", "fui", "faltei"];
const CICLO_OUTROS = ["pendente", "entregue"];

// Tipos cuja data é um prazo ("até 15/12"), e não um dia fixo
const TIPOS_PRAZO = ["atividade", "projeto"];

const API_GITHUB = "https://api.github.com";
const CHAVE_CONFIG = "painel.config"; // chave no localStorage deste aparelho

// ---------- Estado ----------
let dados = null;   // o JSON carregado
let config = {};    // { usuario, repositorio, branch, token }
let sha = null;     // "versão" do arquivo no GitHub (exigida para salvar)

let timerSalvar = null;
let salvando = false;
let salvarDeNovo = false;
let mensagemCommit = "";


// =============================================================
// Datas
// =============================================================

// Converte "2026-12-01" em Date no fuso LOCAL.
// (new Date("2026-12-01") interpreta como UTC e no Brasil vira 30/11 às 21h.)
function paraData(iso) {
    const [ano, mes, dia] = iso.split("-").map(Number);
    return new Date(ano, mes - 1, dia); // mês no JS começa em 0
}

function hojeISO() {
    const h = new Date();
    const mes = String(h.getMonth() + 1).padStart(2, "0");
    const dia = String(h.getDate()).padStart(2, "0");
    return `${h.getFullYear()}-${mes}-${dia}`;
}

// "2026-12-01" -> "Ter, 01/12"
function formatarData(iso) {
    const d = paraData(iso);
    const dia = String(d.getDate()).padStart(2, "0");
    const mes = String(d.getMonth() + 1).padStart(2, "0");
    return `${DIAS_SEMANA[d.getDay()]}, ${dia}/${mes}`;
}

function diasAte(iso) {
    const umDia = 24 * 60 * 60 * 1000;
    return Math.round((paraData(iso) - paraData(hojeISO())) / umDia);
}

function textoRelativo(iso) {
    const n = diasAte(iso);
    if (n === 0) return "hoje";
    if (n === 1) return "amanhã";
    if (n === -1) return "ontem";
    return n > 1 ? `em ${n} dias` : `há ${-n} dias`;
}


// =============================================================
// Regras
// =============================================================

// Faltas atuais = faltas iniciais + (faltas por aula × aulas "faltei")
// Retorna null para matérias que não controlam faltas (UMJ).
function calcularFaltas(materia, faculdade) {
    if (materia.faltasIniciais === undefined) return null;

    const porAula = faculdade.faltasPorAula ?? 1;
    const aulasFaltadas = materia.eventos.filter(
        (ev) => ev.tipo === "aula" && ev.status === "faltei"
    ).length;

    const atuais = materia.faltasIniciais + porAula * aulasFaltadas;
    const restantes = materia.limiteFaltas - atuais;

    let nivel;
    if (restantes < 0) nivel = "reprovado";
    else if (restantes < porAula) nivel = "limite";
    else if (restantes < porAula * 3) nivel = "atencao";
    else nivel = "ok";

    return { atuais, limite: materia.limiteFaltas, restantes, porAula, nivel };
}

function estaAtrasado(evento) {
    return evento.status === "pendente" && evento.data < hojeISO();
}

function ordenarEventos(eventos) {
    return [...eventos].sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);
}

function proximoStatus(evento) {
    const ciclo = evento.tipo === "aula" ? CICLO_AULA : CICLO_OUTROS;
    const atual = ciclo.indexOf(evento.status); // -1 se for um status estranho -> volta pro início
    return ciclo[(atual + 1) % ciclo.length];
}

// Procura o evento ORIGINAL (dentro de "dados") pelo id,
// junto com a matéria a que ele pertence.
function acharEvento(id) {
    for (const fac of dados.faculdades) {
        for (const materia of fac.materias) {
            const evento = materia.eventos.find((ev) => ev.id === id);
            if (evento) return { evento, materia };
        }
    }
    return null;
}


// =============================================================
// Renderização
// =============================================================

function esc(texto) {
    const div = document.createElement("div");
    div.textContent = texto ?? "";
    return div.innerHTML;
}

function textoFaltas(f) {
    const aulas = Math.floor(f.restantes / f.porAula);
    let detalhe;
    if (f.nivel === "reprovado") detalhe = "limite ultrapassado";
    else if (f.nivel === "limite") detalhe = "não pode faltar mais nenhuma aula";
    else detalhe = `pode faltar ${aulas} ${aulas === 1 ? "aula" : "aulas"}`;

    return `<p class="faltas nivel-${f.nivel}">
        Faltas ${f.atuais}/${f.limite}
        <span class="detalhe">· ${detalhe}</span>
    </p>`;
}

// Uma linha de evento (usada nas duas abas).
// O data-id é o que permite saber qual evento foi clicado.
function linhaEvento(ev, titulo, complemento) {
    const classes = ["evento", `status-${ev.status}`];
    if (estaAtrasado(ev)) classes.push("atrasado");
    if (podeEditar()) classes.push("editavel");

    let status = ROTULO_STATUS[ev.status] ?? ev.status;
    if (estaAtrasado(ev)) status = ev.tipo === "aula" ? "Marcar presença" : "Atrasado";

    return `<li class="${classes.join(" ")}" data-id="${ev.id}">
        <span class="marcador">${ICONE_STATUS[ev.status] ?? "?"}</span>
        <span class="info">${titulo}<small>${complemento}</small></span>
        <span class="status">${esc(status)}</span>
    </li>`;
}

function renderChecklist() {
    const html = dados.faculdades.map((fac) => `
        <div class="faculdade">
            <h2>${esc(fac.nome)}</h2>
            ${fac.materias.map((m) => renderMateria(m, fac)).join("")}
        </div>
    `).join("");

    document.getElementById("checklist").innerHTML = html;
}

function renderMateria(materia, faculdade) {
    const faltas = calcularFaltas(materia, faculdade);

    const linhas = ordenarEventos(materia.eventos).map((ev) => {
        const prefixo = TIPOS_PRAZO.includes(ev.tipo) ? "até " : "";
        return linhaEvento(
            ev,
            esc(ROTULO_TIPO[ev.tipo] ?? ev.tipo),
            prefixo + formatarData(ev.data)
        );
    }).join("");

    return `<article class="materia">
        <header>
            <h3>${esc(materia.nome)}</h3>
            <span class="sigla">${esc(materia.sigla ?? "")}</span>
        </header>
        ${faltas ? textoFaltas(faltas) : ""}
        <ul class="eventos">${linhas}</ul>
    </article>`;
}

function renderCalendario() {
    // 1. "Achata" a estrutura aninhada numa lista só
    const todos = dados.faculdades.flatMap((fac) =>
        fac.materias.flatMap((m) =>
            m.eventos.map((ev) => ({ ...ev, materia: m.nome, faculdade: fac.nome }))
        )
    );

    // 2. Agrupa por data
    const porDia = {};
    for (const ev of ordenarEventos(todos)) {
        (porDia[ev.data] ??= []).push(ev);
    }

    // 3. Um bloco por dia
    const hoje = hojeISO();
    const html = Object.keys(porDia).sort().map((data) => {
        const classes = ["dia"];
        if (data === hoje) classes.push("hoje");
        if (data < hoje) classes.push("passado");

        const linhas = porDia[data].map((ev) => {
            const prazo = TIPOS_PRAZO.includes(ev.tipo) ? " · prazo" : "";
            return linhaEvento(
                ev,
                `<span class="tag">${esc(ev.faculdade)}</span>${esc(ev.materia)}`,
                esc(ROTULO_TIPO[ev.tipo] ?? ev.tipo) + prazo
            );
        }).join("");

        return `<div class="${classes.join(" ")}">
            <h2>${formatarData(data)} <span class="relativo">${textoRelativo(data)}</span></h2>
            <ul class="eventos">${linhas}</ul>
        </div>`;
    }).join("");

    document.getElementById("calendario").innerHTML =
        html || `<p class="vazio">Nenhum evento.</p>`;
}

function renderTudo() {
    renderChecklist();
    renderCalendario();
}


// =============================================================
// Mensagens na tela
// =============================================================

function mostrarErro(mensagem) {
    const el = document.getElementById("erro");
    el.textContent = mensagem;
    el.classList.remove("escondida");
}

function esconderErro() {
    document.getElementById("erro").classList.add("escondida");
}

// Linha pequena embaixo das abas: "Salvando…", "Salvo ✓", erros
function mostrarSync(texto, tipo = "") {
    const el = document.getElementById("sync");
    el.textContent = texto;
    el.className = `sync ${tipo}`;
}


// =============================================================
// Configuração (guardada só neste aparelho)
// =============================================================

function carregarConfig() {
    try {
        config = JSON.parse(localStorage.getItem(CHAVE_CONFIG)) ?? {};
    } catch {
        config = {};
    }
}

function guardarConfig() {
    try {
        localStorage.setItem(CHAVE_CONFIG, JSON.stringify(config));
    } catch {
        mostrarSync("Não foi possível guardar a conexão neste navegador.", "erro");
    }
}

function podeEditar() {
    return Boolean(config.token && config.usuario && config.repositorio && sha);
}

// No GitHub Pages o endereço é usuario.github.io/repositorio/,
// então dá para descobrir usuário e repositório sozinho.
function detectarRepositorio() {
    const host = location.hostname;
    if (!host.endsWith(".github.io")) return {};
    const usuario = host.split(".")[0];
    const repositorio = location.pathname.split("/")[1] || host;
    return { usuario, repositorio };
}

function preencherFormulario() {
    const detectado = detectarRepositorio();
    document.getElementById("cfg-usuario").value = config.usuario ?? detectado.usuario ?? "";
    document.getElementById("cfg-repositorio").value = config.repositorio ?? detectado.repositorio ?? "";
    document.getElementById("cfg-branch").value = config.branch ?? "main";
    document.getElementById("cfg-token").value = config.token ?? "";
}

function configurarFormulario() {
    const form = document.getElementById("config");

    document.getElementById("botao-config").addEventListener("click", () => {
        preencherFormulario();
        form.classList.toggle("escondida");
    });

    form.addEventListener("submit", async (e) => {
        e.preventDefault(); // não recarrega a página
        config = {
            usuario: document.getElementById("cfg-usuario").value.trim(),
            repositorio: document.getElementById("cfg-repositorio").value.trim(),
            branch: document.getElementById("cfg-branch").value.trim() || "main",
            token: document.getElementById("cfg-token").value.trim(),
        };
        guardarConfig();
        const ok = await carregarDoGitHub();
        if (ok) form.classList.add("escondida");
    });

    document.getElementById("cfg-desconectar").addEventListener("click", () => {
        config = {};
        sha = null;
        try { localStorage.removeItem(CHAVE_CONFIG); } catch {}
        form.classList.add("escondida");
        mostrarSync("Desconectado. Modo somente leitura.");
        if (dados) renderTudo();
    });
}


// =============================================================
// GitHub API
// =============================================================

// O GitHub manda e recebe o arquivo em Base64.
// Os passos com TextEncoder/TextDecoder existem para não quebrar acentos.
function base64ParaTexto(b64) {
    const binario = atob(b64.replace(/\n/g, ""));
    const bytes = Uint8Array.from(binario, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}

function textoParaBase64(texto) {
    const bytes = new TextEncoder().encode(texto);
    let binario = "";
    bytes.forEach((b) => (binario += String.fromCharCode(b)));
    return btoa(binario);
}

function urlArquivo() {
    const u = encodeURIComponent(config.usuario);
    const r = encodeURIComponent(config.repositorio);
    return `${API_GITHUB}/repos/${u}/${r}/contents/dados.json`;
}

async function chamarApi(url, opcoes = {}) {
    const resposta = await fetch(url, {
        ...opcoes,
        cache: "no-store",
        headers: {
            Authorization: `Bearer ${config.token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            ...(opcoes.body ? { "Content-Type": "application/json" } : {}),
        },
    });

    if (!resposta.ok) {
        const mensagens = {
            401: "Token inválido ou expirado.",
            403: "O token não tem permissão de escrita neste repositório.",
            404: "Repositório ou arquivo não encontrado (confira usuário, repositório e o acesso do token).",
            409: "O arquivo mudou em outro aparelho.",
        };
        const erro = new Error(mensagens[resposta.status] ?? `Erro do GitHub (HTTP ${resposta.status}).`);
        erro.status = resposta.status;
        throw erro;
    }
    return resposta.json();
}

// Lê o dados.json direto pela API (sempre a versão mais nova,
// sem esperar o Pages atualizar) e guarda o sha para salvar depois.
async function carregarDoGitHub() {
    mostrarSync("Conectando ao GitHub…");
    try {
        const url = `${urlArquivo()}?ref=${encodeURIComponent(config.branch)}`;
        const arquivo = await chamarApi(url);
        dados = JSON.parse(base64ParaTexto(arquivo.content));
        sha = arquivo.sha;
        esconderErro();
        renderTudo();
        mostrarSync("Conectado · toque num item para mudar o status", "ok");
        return true;
    } catch (erro) {
        console.error(erro);
        sha = null;
        mostrarSync(`Não foi possível conectar: ${erro.message}`, "erro");
        return false;
    }
}

async function salvarNoGitHub() {
    const conteudo = JSON.stringify(dados, null, 2) + "\n";
    const resposta = await chamarApi(urlArquivo(), {
        method: "PUT",
        body: JSON.stringify({
            message: mensagemCommit,
            content: textoParaBase64(conteudo),
            sha,              // prova que estamos editando a versão mais recente
            branch: config.branch,
        }),
    });
    sha = resposta.content.sha; // nova versão
}

// Espera um pouco antes de salvar: se você tocar 2 vezes seguidas
// (pendente -> fui -> faltei), vira um commit só.
function agendarSalvamento(mensagem) {
    mensagemCommit = mensagem;
    mostrarSync("Alterações pendentes…");
    clearTimeout(timerSalvar);
    timerSalvar = setTimeout(salvar, 1000);
}

async function salvar() {
    if (salvando) {            // já tem um salvamento em andamento:
        salvarDeNovo = true;   // salva de novo quando ele terminar
        return;
    }
    salvando = true;
    mostrarSync("Salvando…");

    try {
        await salvarNoGitHub();
        mostrarSync("Salvo ✓", "ok");
    } catch (erro) {
        console.error(erro);
        if (erro.status === 409) {
            // Outro aparelho salvou antes: pega a versão nova e avisa
            await carregarDoGitHub();
            mostrarSync("O arquivo mudou em outro aparelho. Dados atualizados, toque de novo no item.", "erro");
        } else {
            mostrarSync(`Não salvou: ${erro.message} Toque aqui para tentar de novo.`, "erro");
        }
    } finally {
        salvando = false;
        if (salvarDeNovo) {
            salvarDeNovo = false;
            salvar();
        }
    }
}


// =============================================================
// Cliques nos eventos
// =============================================================

function configurarCliques() {
    // Um único "ouvinte" no <main> serve para todos os itens das duas abas,
    // mesmo os que são recriados a cada renderização (delegação de eventos).
    document.querySelector("main").addEventListener("click", (e) => {
        const linha = e.target.closest(".evento");
        if (!linha) return;

        if (!podeEditar()) {
            mostrarSync("Somente leitura. Toque em ⚙ para conectar ao GitHub.");
            return;
        }

        const achado = acharEvento(Number(linha.dataset.id));
        if (!achado) return;

        const { evento, materia } = achado;
        evento.status = proximoStatus(evento);
        renderTudo(); // atualiza a tela na hora, sem esperar o GitHub

        agendarSalvamento(
            `Painel: ${materia.nome} · ${ROTULO_TIPO[evento.tipo] ?? evento.tipo} ${formatarData(evento.data)} → ${ROTULO_STATUS[evento.status]}`
        );
    });

    // Tocar na mensagem de erro tenta salvar de novo
    document.getElementById("sync").addEventListener("click", (e) => {
        if (e.currentTarget.classList.contains("erro") && podeEditar()) salvar();
    });
}


// =============================================================
// Abas
// =============================================================

function ativarAba(nome) {
    document.querySelectorAll(".aba").forEach((secao) => {
        secao.classList.toggle("escondida", secao.id !== nome);
    });
    document.querySelectorAll("nav button").forEach((botao) => {
        botao.classList.toggle("ativa", botao.dataset.aba === nome);
    });
}

function configurarAbas() {
    document.querySelectorAll("nav button").forEach((botao) => {
        botao.addEventListener("click", () => ativarAba(botao.dataset.aba));
    });
    ativarAba("checklist");
}


// =============================================================
// Início
// =============================================================

// Leitura sem conexão: o dados.json publicado no próprio site
async function carregarDoSite() {
    const resposta = await fetch("dados.json", { cache: "no-cache" });
    if (!resposta.ok) {
        throw new Error(`Não foi possível carregar dados.json (HTTP ${resposta.status}).`);
    }
    return resposta.json();
}

async function iniciar() {
    document.getElementById("hoje").textContent = `Hoje: ${formatarData(hojeISO())}`;
    configurarAbas();
    configurarFormulario();
    configurarCliques();
    carregarConfig();

    // Conectado: tenta ler direto do GitHub (versão mais nova)
    if (config.token && await carregarDoGitHub()) return;

    // Sem conexão (ou se o GitHub falhou): lê do site, só leitura
    try {
        dados = await carregarDoSite();
        renderTudo();
        if (!config.token) mostrarSync("Somente leitura. Toque em ⚙ para conectar ao GitHub.");
    } catch (erro) {
        console.error(erro);
        mostrarErro(`Erro ao carregar os dados: ${erro.message}`);
    }
}

iniciar();
