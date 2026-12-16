(function(){
  "use strict";

  // ---------- Conexão Supabase ----------
  // A chave abaixo é a "publishable key" — pública por natureza, protegida pela RLS/pelas
  // funções do banco, não pelo sigilo dela. A chave administrativa (secret key) nunca entra aqui.
  var SUPABASE_URL = "https://ioriaudishmjmkhhvcdx.supabase.co";
  var SUPABASE_PUBLISHABLE_KEY = "sb_publishable_f9obPdRj169R26hGZdLD5A_7iI-47La";

  var params = new URLSearchParams(location.search);
  var PROJECT_SLUG = params.get("p") || "";
  var PROJECT_TOKEN = params.get("t") || "";
  // Resolve código curto/amigável por uma Edge Function (não pela RPC resolver_link_curto
  // diretamente) porque só uma Edge Function enxerga o IP de quem chama — é o que permite
  // limitar tentativas automatizadas de adivinhação, já que o link amigável não tem sufixo
  // aleatório por decisão deliberada.
  var RESOLVE_FUNCTION_URL = SUPABASE_URL + "/functions/v1/resolve-friendly-link";
  // Link amigável (ex.: briefing.operationwebinar.com.br/gaia-one): o GitHub Pages serve este
  // mesmo script via 404.html quando o caminho não é um arquivo real, mantendo a URL original na
  // barra de endereço — então o primeiro segmento do caminho é o código do projeto. Um segmento
  // com ponto (index.html, app.js, 404.html, favicon.ico...) nunca é um código de verdade — o
  // gerador de slug amigável nunca produz ponto — então é ignorado aqui.
  var primeiroSegmento = location.pathname.split("/").filter(Boolean)[0] || "";
  var PATH_CODE = primeiroSegmento.indexOf(".") === -1 ? primeiroSegmento : "";
  var SHORT_CODE = params.get("c") || PATH_CODE || "";

  function callRpc(fnName, args){
    return fetch(SUPABASE_URL + "/rest/v1/rpc/" + fnName, {
      method: "POST",
      headers: {
        "apikey": SUPABASE_PUBLISHABLE_KEY,
        "Authorization": "Bearer " + SUPABASE_PUBLISHABLE_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(args)
    }).then(function(resp){
      return resp.json().then(function(data){
        if (!resp.ok){
          var msg = (data && (data.message || data.hint)) || ("erro " + resp.status);
          throw new Error(msg);
        }
        return data;
      });
    });
  }

  function mostrarGatekeeper(){
    document.getElementById("mainWrap").style.display = "none";
    document.getElementById("gatekeeper").style.display = "block";
  }

  function mostrarFinalizado(){
    document.getElementById("mainWrap").style.display = "none";
    document.getElementById("finalizedScreen").style.display = "block";
  }

  function mostrarMuitasTentativas(){
    document.getElementById("mainWrap").style.display = "none";
    document.getElementById("rateLimitScreen").style.display = "block";
  }

  // Resolve o código curto/amigável pela Edge Function com limite de tentativas (não pela RPC
  // resolver_link_curto direto — essa RPC não é mais chamável por quem navega no site).
  function resolverCodigoCurto(codigo){
    return fetch(RESOLVE_FUNCTION_URL, {
      method: "POST",
      headers: { "apikey": SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ p_code: codigo })
    }).then(function(resp){
      return resp.json().then(function(data){
        if (resp.status === 429){
          var err = new Error("muitas tentativas");
          err.rateLimited = true;
          throw err;
        }
        if (!resp.ok) throw new Error(data.error || ("erro " + resp.status));
        return data;
      });
    });
  }

  // Sonda o servidor antes de montar o formulário: list_attachments passa pela mesma validação
  // de slug+token+finalização que save_answer/finalize_briefing usam, então se o briefing já foi
  // finalizado essa chamada falha com "briefing finalizado" — o bloqueio é decidido no banco, não
  // só escondendo a tela no navegador.
  function verificarAcessoEMontar(){
    callRpc("list_attachments", { p_slug: PROJECT_SLUG, p_token: PROJECT_TOKEN })
      .then(function(){ montarFormulario(); })
      .catch(function(err){
        if (err.message === "briefing finalizado"){ mostrarFinalizado(); }
        else { mostrarGatekeeper(); }
      });
  }

  // Quatro formas de chegar aqui: link longo (?p=slug&t=token, sempre funciona, nunca removido),
  // link curto por query string (?c=código), link amigável por caminho (/código — SHORT_CODE já
  // inclui os dois, resolvendo pro mesmo slug/token por trás via RPC, sem expor nada a mais na
  // URL do que o próprio código), ou nenhum dos três (link incompleto).
  if (PROJECT_SLUG && PROJECT_TOKEN){
    verificarAcessoEMontar();
  } else if (SHORT_CODE){
    resolverCodigoCurto(SHORT_CODE)
      .then(function(data){
        PROJECT_SLUG = data.slug;
        PROJECT_TOKEN = data.token;
        verificarAcessoEMontar();
      })
      .catch(function(err){
        if (err && err.rateLimited){ mostrarMuitasTentativas(); }
        else { mostrarGatekeeper(); }
      });
  } else {
    mostrarGatekeeper();
  }

  function montarFormulario(){

  // ---------- Anexos (upload real, via Edge Function + Storage) ----------
  // A Edge Function "get-upload-url" valida o link (slug+token) e devolve uma URL assinada
  // de upload — a chave administrativa nunca chega neste navegador, só a publishable key.
  var storageClient = window.supabase
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
    : null;
  var EDGE_FUNCTION_URL = SUPABASE_URL + "/functions/v1/get-upload-url";
  var ACCEPTED_PREVIEW = /^image\//;

  function attachListEl_for(qn){
    return document.querySelector('.attach-list[data-attach-q="' + qn + '"]');
  }

  function renderAttachmentRow(container, att, opts){
    opts = opts || {};
    var row = document.createElement("div");
    row.className = "attach-item";
    if (att.id) row.dataset.attachmentId = att.id;

    var thumbHtml;
    if (opts.previewUrl){
      thumbHtml = '<img class="thumb" src="' + opts.previewUrl + '" alt="">';
    } else if (att.content_type && ACCEPTED_PREVIEW.test(att.content_type)){
      thumbHtml = '<span class="thumb-icon">🖼️</span>';
    } else {
      thumbHtml = '<span class="thumb-icon">📄</span>';
    }

    row.innerHTML =
      thumbHtml +
      '<span class="name"></span>' +
      '<span class="status' + (opts.statusClass ? (" " + opts.statusClass) : "") + '"></span>' +
      '<button type="button" class="rm" title="Remover">✕</button>';

    row.querySelector(".name").textContent = att.file_name || "arquivo";
    row.querySelector(".status").textContent = opts.statusText || "";

    row.querySelector(".rm").addEventListener("click", function(){
      if (!att.id){
        row.remove(); // ainda enviando / não registrado no banco — só tira da tela
        return;
      }
      row.querySelector(".rm").disabled = true;
      callRpc("remove_attachment", { p_slug: PROJECT_SLUG, p_token: PROJECT_TOKEN, p_attachment_id: att.id })
        .then(function(){ row.remove(); showToast("Anexo removido."); })
        .catch(function(err){
          row.querySelector(".rm").disabled = false;
          showToast("Não deu pra remover: " + err.message);
        });
    });

    container.appendChild(row);
    return row;
  }

  function handleFileUpload(questionNumber, file){
    if (document.getElementById("hp-field").value) return; // campo-isca
    if (!storageClient){
      showToast("Não deu pra carregar o componente de upload. Recarregue a página.");
      return;
    }
    var container = attachListEl_for(questionNumber);
    var previewUrl = ACCEPTED_PREVIEW.test(file.type) ? URL.createObjectURL(file) : null;
    var row = renderAttachmentRow(container, { file_name: file.name, content_type: file.type }, {
      previewUrl: previewUrl, statusText: "enviando..."
    });

    fetch(EDGE_FUNCTION_URL, {
      method: "POST",
      headers: { "apikey": SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        p_slug: PROJECT_SLUG, p_token: PROJECT_TOKEN,
        p_question: questionNumber, p_file_name: file.name
      })
    }).then(function(resp){
      return resp.json().then(function(data){
        if (!resp.ok) throw new Error(data.error || ("erro " + resp.status));
        return data;
      });
    }).then(function(signed){
      return storageClient.storage.from("briefing-anexos").uploadToSignedUrl(signed.path, signed.token, file)
        .then(function(uploadResult){
          if (uploadResult.error) throw uploadResult.error;
          return callRpc("register_attachment", {
            p_slug: PROJECT_SLUG, p_token: PROJECT_TOKEN, p_question: questionNumber,
            p_storage_path: signed.path, p_file_name: file.name,
            p_content_type: file.type || null, p_size_bytes: file.size || null
          });
        });
    }).then(function(){
      row.querySelector(".status").textContent = "✓ enviado";
      row.querySelector(".status").className = "status ok";
      showToast("Arquivo enviado e confirmado.");
      loadAttachments(); // recarrega pra pegar o id real (necessário pra poder remover depois)
    }).catch(function(err){
      row.querySelector(".status").textContent = "falhou";
      row.querySelector(".status").className = "status err";
      showToast("Não deu pra enviar: " + err.message);
    });
  }

  function loadAttachments(){
    callRpc("list_attachments", { p_slug: PROJECT_SLUG, p_token: PROJECT_TOKEN }).then(function(rows){
      document.querySelectorAll(".attach-list").forEach(function(el){ el.innerHTML = ""; });
      (rows || []).forEach(function(att){
        var container = attachListEl_for(att.question_number);
        if (container) renderAttachmentRow(container, att, { statusText: "", statusClass: "ok" });
      });
    }).catch(function(err){
      showToast("Não deu pra carregar anexos já enviados: " + err.message);
    });
  }

  var STORAGE_KEY = "ow_questionario_especialista_v1";

  var BLOCKS = [
    {
      title: "A oferta que será vendida no webinário",
      questions: [
        { n:1, title:"Nome e formato do produto",
          prompt:"Qual é o nome do produto que será vendido no webinário e qual é o formato dele (curso gravado, mentoria em grupo, acompanhamento individual, software, comunidade ou outro)?",
          hints:["Esse produto já existe e já foi vendido, ou vai ser lançado agora?","Em uma frase: que resultado ele promete para o aluno?","Quanto tempo dura o acesso ou o programa?"] },
        { n:2, title:"O que o comprador recebe",
          prompt:"Quando alguém compra, o que exatamente recebe? Liste tudo: módulos, aulas, encontros, materiais, ferramentas e acessos.",
          hints:["Quantos módulos e aulas, e quanto tempo de conteúdo no total?","Qual parte da entrega os alunos mais elogiam?","Tem algo incluído que você nunca destaca, mas que tem valor?"],
          attach:"Print da área de membros ou a grade de módulos, se tiver." },
        { n:3, title:"Acompanhamento",
          prompt:"Depois da compra, como o aluno é acompanhado? Tem encontros ao vivo, grupo, suporte, correção de atividades, plantão de dúvidas?",
          hints:["Com que frequência acontece e por quanto tempo?","Quem atende: você, a equipe ou monitores?","Qual o tempo médio de resposta a uma dúvida?"] },
        { n:4, title:"Preço cheio",
          prompt:"Qual é o preço cheio do produto fora do webinário?",
          hints:["Já foi vendido por esse valor? Quantas vezes?","Quais formas de pagamento e parcelamento existem?"] },
        { n:5, title:"Preço do webinário",
          prompt:"Qual vai ser o preço ou a condição especial para quem comprar durante o webinário?",
          hints:["Por que essa condição existe só no webinário?","Qual o valor da parcela no maior parcelamento?","Tem upsell, order bump ou downsell previsto?"] },
        { n:6, title:"Custo de acesso direto ao especialista",
          prompt:"Quanto custa hoje uma consultoria, sessão individual ou contratação direta sua?",
          hints:["Você já vendeu esse atendimento? Para quantas pessoas?","Tem lista de espera ou agenda limitada?"] },
        { n:7, title:"Bônus",
          prompt:"Quais bônus entram na oferta? Para cada um, diga o que é e qual problema ele resolve para o aluno.",
          hints:["Algum bônus é exclusivo de quem compra no webinário?","Quanto custaria cada bônus se fosse vendido separado?"] },
        { n:8, title:"Garantia",
          prompt:"Qual é a garantia do produto? Quantos dias e com quais condições?",
          hints:["Existe garantia condicional (ex.: aplicou o método e não teve resultado, devolvemos o dinheiro)?","Qual foi a taxa de reembolso nas últimas vendas?"] },
        { n:9, title:"Escassez e prazo",
          prompt:"Por quanto tempo a condição do webinário fica aberta e o que acontece depois que ela fecha?",
          hints:["Há limite de vagas? Por quê?","O preço sobe depois? Para quanto?","Algum bônus sai quando o prazo acaba?"] }
      ]
    },
    {
      title: "Quem vai estar no webinário",
      questions: [
        { n:10, title:"Origem e temperatura do público",
          prompt:"De onde vem o público do webinário: sua base, anúncios, Instagram, YouTube, indicação? Quanto essas pessoas já conhecem você?",
          hints:["Qual o tamanho de cada fonte (seguidores, lista de e-mails, grupos)?","Qual parcela já comprou algo seu antes?","Você já fez algum webinário ou lançamento para esse público? Como foi?"] },
        { n:11, title:"Pesquisa com o público",
          prompt:"Você já fez alguma pesquisa com o seu público (formulário, caixinha de perguntas, enquete, conversa com alunos)? Quais foram os resultados?",
          hints:["Quais dores e frases aparecem com mais frequência?","Qual o perfil predominante: idade, profissão, momento de vida, renda?","Se não tem pesquisa: quais são as 3 perguntas que mais chegam no seu direct?"],
          attach:"Planilha ou prints da pesquisa, ou prints de directs e comentários." },
        { n:12, title:"Objeções ao produto do webinário",
          prompt:"Quando alguém desiste de comprar, quais motivos essa pessoa dá?",
          hints:["E quais motivos você acha que existem, mas ninguém fala?","Aparecem objeções sobre preço, falta de tempo, \"será que funciona para mim?\" ou \"já tentei e não deu certo\"?","Qual a dúvida mais comum antes de comprar?"] },
        { n:13, title:"Desejo e tentativas anteriores",
          prompt:"O que o seu público mais quer conquistar? E o que essas pessoas já tentaram antes de chegar até você que não funcionou?",
          hints:["Por que as outras soluções falharam para elas?","Como fica a vida delas se conseguirem o resultado?","Como fica a vida delas se nada mudar nos próximos 12 meses?"] }
      ]
    },
    {
      title: "O especialista",
      questions: [
        { n:14, title:"História pessoal",
          prompt:"Conte a sua história com esse tema: como era antes, qual foi o ponto de virada e como chegou ao que faz hoje.",
          hints:["Qual foi o momento mais difícil?","O que você descobriu que mudou tudo?","Tem alguma passagem que você nunca contou publicamente?"] },
        { n:15, title:"Resultados do especialista",
          prompt:"Quais resultados você mesmo conquistou com o que ensina? Traga números sempre que possível.",
          hints:["Quantos alunos ou clientes você já atendeu?","Faturamento, tempo de mercado, prêmios, marcos importantes?","Qual resultado seu é mais impressionante para o seu público?"],
          attach:"Prints ou comprovantes dos resultados." },
        { n:16, title:"Autoridade de terceiros",
          prompt:"Quem reconhece o seu trabalho além de você? Mídia, empresas, parceiros, eventos, certificações, pessoas conhecidas.",
          hints:["Já apareceu em TV, jornal, podcast ou palco?","Trabalhou com marcas ou nomes que o seu público conhece?"],
          attach:"Links, logos e fotos." }
      ]
    },
    {
      title: "Prova",
      questions: [
        { n:17, title:"Depoimentos (mínimo 5)",
          prompt:"Envie pelo menos 5 depoimentos de alunos ou clientes (vídeo, print ou texto). Para cada um, conte quem é a pessoa, como ela estava antes e qual resultado teve.",
          hints:["Algum depoimento mostra que dá certo mesmo para quem tem pouco tempo, é iniciante ou tem outra dificuldade comum?","Tem depoimento de alguém parecido com o público do webinário?"],
          attach:"Os arquivos dos depoimentos." },
        { n:18, title:"Cases aprofundados (1 ou 2)",
          prompt:"Escolha 1 ou 2 alunos com a melhor transformação e conte a história completa: ponto de partida, o que fizeram, resultado e em quanto tempo.",
          hints:["O que quase fez essa pessoa desistir?","Ela toparia gravar um vídeo ou participar ao vivo?"] }
      ]
    },
    {
      title: "Conteúdo e materiais de venda",
      questions: [
        { n:19, title:"Método do especialista",
          prompt:"Qual é o seu método? Explique as etapas ou os pilares na ordem em que o aluno passa por eles.",
          hints:["O método tem nome?","O que o seu método faz diferente do que o mercado ensina?","Qual o erro mais comum que o seu método corrige?"] },
        { n:20, title:"Transcrições dos materiais de venda",
          prompt:"Quais materiais de venda você já tem? Página de vendas, VSL, aulas, lives, webinários anteriores, roteiros.",
          hints:["Qual desses materiais vendeu melhor?","Tem algum material que você não usa mais? Por quê?"],
          attach:"Links ou arquivos (áudio, vídeo ou transcrição)." },
        { n:21, title:"Histórico de vendas",
          prompt:"Como foram as vendas desse produto até agora? Quantas vendas, em quais períodos e por quais canais?",
          hints:["Qual foi a taxa de conversão das últimas ações (webinário, lançamento, perpétuo)?","Qual o ticket médio e o faturamento das últimas campanhas?","O que funcionou melhor e o que deu errado?"],
          attach:"Prints do painel da plataforma (Hotmart, Kiwify, Eduzz etc.)." }
      ]
    }
  ];

  var TOTAL_QUESTIONS = BLOCKS.reduce(function(sum, b){ return sum + b.questions.length; }, 0);

  // ---------- Persistência local (autosave) ----------
  function loadState(){
    try{
      var raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    }catch(e){ return {}; }
  }
  function saveState(state){
    try{ localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }catch(e){ /* sem storage disponível: segue sem salvar */ }
  }

  var state = loadState();
  state.meta = state.meta || {};
  state.answers = state.answers || {};

  // ---------- Construção da página ----------
  var blocksEl = document.getElementById("blocks");

  BLOCKS.forEach(function(block, bi){
    var section = document.createElement("div");
    section.className = "block";

    var head = document.createElement("div");
    head.className = "block-head";
    head.innerHTML =
      '<div class="block-num">' + (bi+1) + '</div>' +
      '<h2></h2>' +
      '<div class="block-count" data-block="'+bi+'"></div>';
    head.querySelector("h2").textContent = block.title;
    section.appendChild(head);

    block.questions.forEach(function(q){
      var card = document.createElement("div");
      card.className = "question";
      card.id = "q-" + q.n;

      var hintsHtml = "";
      if (q.hints && q.hints.length){
        hintsHtml = '<ul class="q-hints">' + q.hints.map(function(h){
          return "<li></li>";
        }).join("") + '</ul>';
      }

      card.innerHTML =
        '<div class="q-top">' +
          '<div class="q-badge">' + q.n + '<span class="sync-dot" data-q="' + q.n + '" data-state="idle"></span></div>' +
          '<div style="flex:1; min-width:0;">' +
            '<div class="q-title"></div>' +
            '<div class="q-prompt"></div>' +
            hintsHtml +
            '<textarea placeholder="Sua resposta..."></textarea>' +
          '</div>' +
        '</div>';

      card.querySelector(".q-title").textContent = q.title;
      card.querySelector(".q-prompt").textContent = q.prompt;
      if (q.hints && q.hints.length){
        var hintLis = card.querySelectorAll(".q-hints li");
        q.hints.forEach(function(h, i){ hintLis[i].textContent = h; });
      }

      if (q.attach){
        var att = document.createElement("div");
        att.className = "attach";
        att.innerHTML = '<span class="pin">📎</span><span></span>';
        att.querySelector("span:last-child").textContent = "Envie também: " + q.attach;
        card.appendChild(att);

        var attachBox = document.createElement("div");
        attachBox.className = "attach-box";
        attachBox.innerHTML =
          '<label class="attach-input-label">📎 Escolher arquivos' +
            '<input type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.mp4,.mov,.mp3,.wav">' +
          '</label>' +
          '<div class="attach-list" data-attach-q="' + q.n + '"></div>';
        card.appendChild(attachBox);

        var fileInput = attachBox.querySelector("input[type=file]");
        fileInput.addEventListener("change", function(){
          var files = Array.prototype.slice.call(this.files);
          var qn = parseInt(this.closest(".question").id.replace("q-",""), 10);
          files.forEach(function(file){ handleFileUpload(qn, file); });
          this.value = "";
        });
      }

      var textarea = card.querySelector("textarea");
      var dot = card.querySelector(".sync-dot");
      textarea.value = state.answers[q.n] || "";
      if (textarea.value.trim()) card.classList.add("answered");
      if (textarea.value.trim()) markSynced(q.n, dot); // já tinha rascunho local; confirma no 1º envio real

      textarea.addEventListener("input", function(){
        state.answers[q.n] = textarea.value;
        card.classList.toggle("answered", textarea.value.trim().length > 0);
        saveState(state);
        updateProgress();
        scheduleSync(q.n, textarea.value, dot);
      });

      section.appendChild(card);
    });

    blocksEl.appendChild(section);
  });

  function updateBlockCounts(){
    document.querySelectorAll("[data-block]").forEach(function(el){
      var bi = parseInt(el.getAttribute("data-block"), 10);
      var qs = BLOCKS[bi].questions;
      var answered = qs.filter(function(q){ return (state.answers[q.n]||"").trim().length>0; }).length;
      el.textContent = answered + "/" + qs.length;
    });
  }

  function updateProgress(){
    var answered = Object.keys(state.answers).filter(function(k){
      return (state.answers[k]||"").trim().length > 0;
    }).length;
    var pct = Math.round((answered / TOTAL_QUESTIONS) * 100);
    document.getElementById("progressFill").style.width = pct + "%";
    document.getElementById("progressLabel").textContent = answered + " de " + TOTAL_QUESTIONS + " respondidas";
    updateBlockCounts();
  }

  // ---------- Sincronização com o banco (debounced, por pergunta) ----------
  var syncTimers = {};
  var syncState = {}; // n -> "idle" | "pending" | "synced" | "error"

  function markSynced(n, dotEl){
    syncState[n] = "synced";
    if (dotEl) dotEl.setAttribute("data-state", "synced");
  }

  function scheduleSync(n, value, dotEl){
    if (document.getElementById("hp-field").value) return; // campo-isca preenchido: ignora silenciosamente
    syncState[n] = "pending";
    if (dotEl) dotEl.setAttribute("data-state", "pending");
    if (syncTimers[n]) clearTimeout(syncTimers[n]);
    syncTimers[n] = setTimeout(function(){
      if (!value || !value.trim()) return;
      callRpc("save_answer", {
        p_slug: PROJECT_SLUG, p_token: PROJECT_TOKEN, p_question: n, p_answer: value
      }).then(function(){
        markSynced(n, dotEl);
      }).catch(function(){
        syncState[n] = "error";
        if (dotEl) dotEl.setAttribute("data-state", "error");
      });
    }, 900);
  }

  // ---------- Campos de identificação ----------
  var fNome = document.getElementById("f-nome");
  var fProduto = document.getElementById("f-produto");
  var fData = document.getElementById("f-data");

  fNome.value = state.meta.nome || "";
  fProduto.value = state.meta.produto || "";
  // toISOString() usa UTC — entre 21h e 23h59 de Brasília já é "amanhã" em UTC, sugerindo a
  // data errada. Intl.DateTimeFormat com a timezone explícita dá a data local de verdade.
  fData.value = state.meta.data || new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

  [["nome", fNome], ["produto", fProduto], ["data", fData]].forEach(function(pair){
    var key = pair[0], el = pair[1];
    el.addEventListener("input", function(){
      state.meta[key] = el.value;
      saveState(state);
    });
  });

  updateProgress();
  loadAttachments(); // carrega anexos já enviados em visitas anteriores a este mesmo link

  // ---------- Resumo / exportação ----------
  function buildSummaryText(){
    var lines = [];
    lines.push("QUESTIONÁRIO DO ESPECIALISTA — OPERATION WEBINAR");
    lines.push("Nome: " + (state.meta.nome || "—"));
    lines.push("Produto: " + (state.meta.produto || "—"));
    lines.push("Data: " + (state.meta.data || "—"));
    lines.push("");
    BLOCKS.forEach(function(block, bi){
      lines.push("BLOCO " + (bi+1) + " · " + block.title.toUpperCase());
      block.questions.forEach(function(q){
        var ans = (state.answers[q.n] || "").trim();
        lines.push("");
        lines.push(q.n + ". " + q.title);
        lines.push(ans ? ans : "(ainda não respondida)");
      });
      lines.push("");
    });
    return lines.join("\n");
  }

  var toastEl = document.getElementById("toast");
  var toastTimer = null;
  function showToast(msg){
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ toastEl.classList.remove("show"); }, 2600);
  }

  var summaryBox = document.getElementById("summaryBox");
  var previewOpen = false;
  document.getElementById("btnPreview").addEventListener("click", function(){
    previewOpen = !previewOpen;
    if (previewOpen){
      summaryBox.textContent = buildSummaryText();
      summaryBox.style.display = "block";
      this.textContent = "🙈 Esconder resumo";
    } else {
      summaryBox.style.display = "none";
      this.textContent = "👁 Ver resumo";
    }
  });

  // ---------- Finalizar (confirmado pelo banco, não só pelo navegador) ----------
  var finalizeBtn = document.getElementById("btnFinalize");
  var finalizeStatus = document.getElementById("finalizeStatus");
  finalizeBtn.addEventListener("click", function(){
    if (document.getElementById("hp-field").value) return;
    finalizeBtn.disabled = true;
    finalizeStatus.className = "finalize-status";
    finalizeStatus.textContent = "Confirmando no servidor...";
    callRpc("finalize_briefing", { p_slug: PROJECT_SLUG, p_token: PROJECT_TOKEN })
      .then(function(){
        finalizeStatus.className = "finalize-status ok";
        finalizeStatus.textContent = "Briefing finalizado! Suas 21 respostas e seus anexos já estão com a equipe Operation Webinar.";
      })
      .catch(function(err){
        finalizeStatus.className = "finalize-status err";
        finalizeStatus.textContent = "Ainda não: " + err.message;
      })
      .finally(function(){
        finalizeBtn.disabled = false;
      });
  });

  // ---------- Limpar respostas (modal próprio, sem confirm() nativo) ----------
  var clearModal = document.getElementById("clearModal");
  document.getElementById("btnClear").addEventListener("click", function(){
    clearModal.classList.add("open");
  });
  document.getElementById("clearCancel").addEventListener("click", function(){
    clearModal.classList.remove("open");
  });
  document.getElementById("clearConfirm").addEventListener("click", function(){
    state = { meta:{}, answers:{} };
    saveState(state);
    clearModal.classList.remove("open");
    showToast("Respostas apagadas.");
    setTimeout(function(){ location.reload(); }, 600);
  });
  clearModal.addEventListener("click", function(e){
    if (e.target === clearModal) clearModal.classList.remove("open");
  });

  } // fim de montarFormulario()

})();
