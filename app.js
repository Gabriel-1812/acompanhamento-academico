// =============================================================
// Painel acadêmico: lê o dados.json e monta as duas abas.
// Tudo é calculado a partir do JSON; para atualizar, edite o
// "status" de um evento lá e recarregue a página.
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

// Tipos cuja data é um prazo ("até 15/12"), e não um dia fixo
const TIPOS_PRAZO = ["atividade", "projeto"];

// Guarda o JSON carregado, para todas as funções usarem
let dados = null;


// ---------- Datas ----------
// Converte "2026-12-01" em Date no fuso LOCAL.
// (new Date("2026-12-01") interpreta como UTC e no Brasil vira 30/11 às 21h.)
function paraData(iso) {
    const [ano, mes, dia] = iso.split("-").map(Number);
    return new Date(ano, mes - 1, dia); // mês no JS começa em 0
}

// Data de hoje no formato "AAAA-MM-DD", para comparar com as do JSON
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

// Quantos dias faltam (negativo = já passou)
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


// ---------- Regras ----------
// Faltas atuais = faltas iniciais + (faltas por aula × aulas marcadas "faltei")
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
    if (restantes < 0) nivel = "reprovado";              // passou do limite
    else if (restantes < porAula) nivel = "limite";      // não pode faltar nenhuma aula
    else if (restantes < porAula * 3) nivel = "atencao"; // pode faltar 1 ou 2 aulas
    else nivel = "ok";

    return { atuais, limite: materia.limiteFaltas, restantes, porAula, nivel };
}

// Pendente com data que já passou
function estaAtrasado(evento) {
    return evento.status === "pendente" && evento.data < hojeISO();
}

// Ordena por data e, no empate, por id
function ordenarEventos(eventos) {
    return [...eventos].sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);
}


// ---------- HTML auxiliar ----------
// Evita que um texto do JSON seja interpretado como HTML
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

// Uma linha de evento. "titulo" muda conforme a aba:
// no checklist mostra o tipo; no calendário, a matéria + o tipo.
function linhaEvento(ev, titulo, complemento) {
    const classes = ["evento", `status-${ev.status}`];
    if (estaAtrasado(ev)) classes.push("atrasado");

    let status = ROTULO_STATUS[ev.status] ?? ev.status;
    if (estaAtrasado(ev)) status = ev.tipo === "aula" ? "Marcar presença" : "Atrasado";

    return `<li class="${classes.join(" ")}">
        <span class="marcador">${ICONE_STATUS[ev.status] ?? "?"}</span>
        <span class="info">${titulo}<small>${complemento}</small></span>
        <span class="status">${esc(status)}</span>
    </li>`;
}


// ---------- Aba Checklist ----------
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


// ---------- Aba Calendário (agenda por dia) ----------
function renderCalendario() {
    // 1. "Achata" a estrutura aninhada: uma lista só, com cada evento
    //    levando junto o nome da matéria e da faculdade.
    const todos = dados.faculdades.flatMap((fac) =>
        fac.materias.flatMap((m) =>
            m.eventos.map((ev) => ({ ...ev, materia: m.nome, faculdade: fac.nome }))
        )
    );

    // 2. Agrupa por data: { "2026-12-01": [ev, ev], ... }
    const porDia = {};
    for (const ev of ordenarEventos(todos)) {
        (porDia[ev.data] ??= []).push(ev);
    }

    // 3. Monta um bloco por dia, em ordem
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


// ---------- Abas ----------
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
    ativarAba("checklist"); // aba inicial
}


// ---------- Carregamento ----------
async function carregarDados() {
    // "no-cache" faz o navegador conferir se o JSON mudou a cada visita
    const resposta = await fetch("dados.json", { cache: "no-cache" });
    if (!resposta.ok) {
        throw new Error(`Não foi possível carregar dados.json (HTTP ${resposta.status}).`);
    }
    return resposta.json(); // lança erro se o JSON estiver mal formatado
}

function mostrarErro(mensagem) {
    const el = document.getElementById("erro");
    el.textContent = mensagem;
    el.classList.remove("escondida");
}

async function iniciar() {
    document.getElementById("hoje").textContent = `Hoje: ${formatarData(hojeISO())}`;
    configurarAbas();

    try {
        dados = await carregarDados();
        renderChecklist();
        renderCalendario();
    } catch (erro) {
        console.error(erro);
        mostrarErro(`Erro ao carregar os dados: ${erro.message}`);
    }
}

iniciar();