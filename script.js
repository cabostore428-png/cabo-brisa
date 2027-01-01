/* ===== Cabo Brisa — script v18 (corrigido) ===== */

var CHAVE = 'cabo-brisa-carrinho-9';
var CHAVE_CUPOM = 'cb-cupom';
var CHAVE_PREMIO = 'cb-premio';
var CHAVE_MEU = 'cb-meu-codigo';
var CHAVE_AVAL = 'cb-avaliacoes';
var CHAVE_AVAL_TRAVA = 'cb-aval-trava';
var CHAVE_ESPERA = 'cb-espera';
var CHAVE_AMOSTRA = 'cb-amostra-usada';
var CHAVE_PERFIL = 'cb-perfil';
var CHAVE_CHAT = 'cb-chat';
var CHAVE_SOM = 'cb-som';
var CHAVE_BARRA = 'cb-barra-vista';

var MINIMO = 20;
var GRATIS_ACIMA = 80;
var MEU_WHATS = '5522981551818';
var MEU_TELEGRAM = 'cabobrisa';
var CUPOM_VALOR = 5;
var INDICACAO_VALOR = 2;
var NL = String.fromCharCode(10);

var API = /(^|\.)cabostore\.de$/.test(location.hostname) ? 'https://api.cabostore.de' : '';

var PRODUTOS = {
  maconha: { nome: 'Prensado', desde: 'lote prensado, 5 g no mínimo', precoG: 5, min: 5, passo: 5, foto: 'lote1.jpg', unidade: 'g' },
  mdma: { nome: 'MDMA', desde: 'bala, 1 unidade no mínimo', precoG: 50, min: 1, passo: 1, foto: 'mdma.jpg', unidade: 'un' }
};

var KITS = {
  kit1: { nome: 'Kit 10 g', g: 10, preco: 45 },
  kit2: { nome: 'Kit 20 g', g: 20, preco: 80 }
};

var FAIXAS_FRETE = [
  [28900, 28902, 'Centro', 5],
  [28903, 28904, 'Passagem', 6],
  [28905, 28906, 'Vila Nova', 6],
  [28907, 28908, 'Palmeiras / Braga', 7],
  [28909, 28910, 'Foguete', 8],
  [28911, 28912, 'Jardim Esperança', 7],
  [28913, 28914, 'São Cristóvão / Ogiva', 8],
  [28915, 28916, 'Porto do Carro', 7],
  [28917, 28919, 'Tamoios', 12],
  [28920, 28929, 'Peró / Cabo Frio', 12]
];

var DESTAQUES = [
  { nome: 'Rafa', g: 120 },
  { nome: 'Bia', g: 95 },
  { nome: 'Dudu', g: 70 }
];

var ESTOQUE = { maconha: 0, mdma: 0 };

var cart = [];
var frete = null;
var zonaFrete = '';
var foraRegiao = false;
var cepCalculado = '';
var descontoCupom = 0;
var descontoIndicacao = 0;
var codigoIndicador = '';
var notaAtual = 0;
var codigoAtual = '';
var enderecoAtual = '';
var remoto = false;
var conta = null;
var modoConta = 'entrar';
var chatId = '';
var chatUltimo = 0;
var chatTimer = null;
var chatVistos = {};
var somLigado = true;
var audioCtx = null;
var codigoPendente = '';
var navegando = false;
var threeCarregando = false;

function url(p) { return API + p; }
function esc(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function numero(n) { return String(n).replace('.', ','); }
function formatar(v) { return 'R$ ' + Number(v || 0).toFixed(2).replace('.', ','); }
function ler(c, padrao) { try { var v = JSON.parse(localStorage.getItem(c)); return v == null ? padrao : v; } catch (e) { return padrao; } }
function gravar(c, v) { try { localStorage.setItem(c, JSON.stringify(v)); } catch (e) {} }
function byId(id) { return document.getElementById(id); }

/* ---------- som ---------- */

function tocar(freq, dur, tipo) {
  if (!somLigado) return;
  try {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
    var o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = tipo || 'triangle';
    o.frequency.value = freq;
    var agora = audioCtx.currentTime;
    if (g.gain.setValueAtTime) g.gain.setValueAtTime(0.06, agora);
    g.gain.exponentialRampToValueAtTime(0.0001, agora + Math.max(0.02, dur || 0.08));
    o.connect(g); g.connect(audioCtx.destination);
    o.start(agora); o.stop(agora + Math.max(0.02, dur || 0.08));
  } catch (e) {}
}

function somClique() {
  var base = [520, 610, 470, 690, 560, 640][Math.floor(Math.random() * 6)];
  tocar(base + Math.random() * 40, 0.08, 'square');
}
function somAdicionar() { tocar(440, 0.09); setTimeout(function () { tocar(660, 0.11); }, 70); }
function somErro() { tocar(220, 0.16, 'sawtooth'); }

function alternarSom() {
  somLigado = !somLigado;
  gravar(CHAVE_SOM, somLigado);
  var btn = byId('btnSom');
  if (btn) btn.textContent = somLigado ? 'Som' : 'Mudo';
  var a = byId('ambiente');
  if (!a) return;
  if (somLigado) { a.play().catch(function () {}); tocar(600, 0.1); }
  else a.pause();
}

function iniciarAmbiente() {
  var a = byId('ambiente');
  if (!a) return;
  a.volume = 0;
  a.play().then(function () {
    var v = 0;
    var t = setInterval(function () {
      v += 0.03;
      a.volume = Math.min(0.28, v);
      if (v >= 0.28) clearInterval(t);
    }, 120);
  }).catch(function () {});
}

/* ---------- abertura ---------- */

function montarTablete() {
  var palco = byId('palco');
  if (!palco || !('WebGLRenderingContext' in window)) return;
  if (window.THREE) { iniciar3D(); return; }
  if (threeCarregando) return;
  threeCarregando = true;

  var s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/npm/three@0.140.0/build/three.min.js';
  s.async = true;
  s.onload = iniciar3D;
  s.onerror = function () { threeCarregando = false; };
  document.head.appendChild(s);
}

function iniciar3D() {
  var palco = byId('palco');
  var img = palco && palco.querySelector('img');
  if (!window.THREE || !img) return;
  if (palco.querySelector('canvas')) return;

  if (img.complete && img.naturalWidth) construir();
  else img.addEventListener('load', construir, { once: true });

  function construir() {
    var w = palco.clientWidth, h = palco.clientHeight;
    if (!w || !h || palco.querySelector('canvas')) return;

    var cena = new THREE.Scene();
    var cam = new THREE.PerspectiveCamera(32, w / h, 0.1, 100);
    cam.position.set(0, 0, 8.6);

    var ren = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    ren.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    ren.setSize(w, h);
    ren.outputEncoding = THREE.sRGBEncoding;
    palco.appendChild(ren.domElement);
    img.style.display = 'none';

    var loader = new THREE.TextureLoader();
    var src = img.getAttribute('src') || '';
    if (/^https?:\/\//i.test(src)) loader.setCrossOrigin('anonymous');
    var tex = loader.load(src);
    tex.encoding = THREE.sRGBEncoding;

    var escuro = new THREE.MeshStandardMaterial({ color: 0x1b1e17, roughness: 0.95 });
    var lado = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.62, metalness: 0.15 });

    var geo = new THREE.BoxGeometry(2.05, 3.25, 0.85);
    var tablete = new THREE.Mesh(geo, [lado, lado, escuro, escuro, lado, lado]);
    tablete.rotation.x = -0.04;

    var grupo = new THREE.Group();
    grupo.add(tablete);
    cena.add(grupo);

    cena.add(new THREE.AmbientLight(0xffffff, 0.85));

    var principal = new THREE.DirectionalLight(0xfff2dc, 1.5);
    principal.position.set(3.4, 5, 4.2);
    cena.add(principal);

    var verde = new THREE.DirectionalLight(0x9ee04a, 1.15);
    verde.position.set(-4.2, -1.6, -3.4);
    cena.add(verde);

    var alvo = 0, atual = 0, arrastando = false, ultimoX = 0, pausa = 0;

    ren.domElement.addEventListener('pointerdown', function (e) {
      arrastando = true;
      ultimoX = e.clientX;
      try { ren.domElement.setPointerCapture(e.pointerId); } catch (err) {}
    });

    ren.domElement.addEventListener('pointermove', function (e) {
      if (!arrastando) return;
      alvo += (e.clientX - ultimoX) * 0.012;
      ultimoX = e.clientX;
      pausa = Date.now() + 2500;
    });

    function soltar() { arrastando = false; }
    ren.domElement.addEventListener('pointerup', soltar);
    ren.domElement.addEventListener('pointercancel', soltar);

    function animar() {
      requestAnimationFrame(animar);
      if (!arrastando && Date.now() > pausa) alvo += 0.006;
      atual += (alvo - atual) * 0.12;
      grupo.rotation.y = atual;
      ren.render(cena, cam);
    }
    animar();

    function ajustar() {
      var nw = palco.clientWidth, nh = palco.clientHeight;
      if (!nw || !nh) return;
      cam.aspect = nw / nh;
      cam.updateProjectionMatrix();
      ren.setSize(nw, nh);
    }
    window.addEventListener('resize', ajustar);
  }
}

function ligarAbertura() {
  var toldo = byId('toldo');
  if (!toldo) return;
  window.addEventListener('scroll', function () {
    toldo.classList.toggle('aberto', window.scrollY > 40);
  }, { passive: true });
}

/* ---------- movimento ---------- */

function animarEntrada() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !window.IntersectionObserver) return;

  var alvos = document.querySelectorAll('main section > *');
  var obs = new IntersectionObserver(function (entradas) {
    for (var i = 0; i < entradas.length; i++) {
      if (entradas[i].isIntersecting) {
        entradas[i].target.classList.add('in');
        obs.unobserve(entradas[i].target);
      }
    }
  }, { rootMargin: '0px 0px -12% 0px', threshold: 0.05 });

  for (var j = 0; j < alvos.length; j++) {
    alvos[j].classList.add('reveal');
    alvos[j].style.transitionDelay = Math.min(j, 6) * 40 + 'ms';
    obs.observe(alvos[j]);
  }
}

function parallaxAbertura() {
  var foto = document.querySelector('.hero picture img');
  var palco = byId('palco');
  if (!foto) return;

  window.addEventListener('scroll', function () {
    var y = window.scrollY;
    if (y > window.innerHeight) return;
    foto.style.transform = 'translate3d(0,' + (y * 0.16) + 'px,0) scale(1.08)';
    if (palco) palco.style.transform = 'translate3d(0,' + (y * 0.06) + 'px,0)';
  }, { passive: true });

  var hero = byId('hero');
  if (!hero) return;
  hero.addEventListener('pointermove', function (e) {
    var x = (e.clientX / window.innerWidth - 0.5) * 14;
    var yy = (e.clientY / window.innerHeight - 0.5) * 10;
    if (palco) palco.style.transform = 'translate3d(' + x + 'px,' + yy + 'px,0)';
  });
}

/* ---------- cardápio ---------- */

function montarCards() {
  var alvo = byId('cards');
  if (!alvo) return;
  var html = '';
  for (var id in PRODUTOS) {
    if (!Object.prototype.hasOwnProperty.call(PRODUTOS, id)) continue;
    var p = PRODUTOS[id];
    var un = p.unidade || 'g';
    html += '<div class="card">'
      + '<div class="foto"><img src="' + esc(p.foto) + '" alt="' + esc(p.nome) + '" loading="lazy"></div>'
      + '<div class="corpo">'
      + '<h3>' + esc(p.nome) + '</h3>'
      + '<p class="desde">' + esc(p.desde) + '</p>'
      + '<p class="preco">' + formatar(p.precoG) + ' <span>/ ' + esc(un) + '</span></p>'
      + '<div class="controles">'
      + '<input id="q-' + esc(id) + '" type="number" min="' + p.min + '" step="' + p.passo + '" value="' + p.min + '">'
      + '<span class="un">' + esc(un) + '</span>'
      + '</div>'
      + '<button class="botao" onclick="adicionar(\'' + esc(id) + '\')">Adicionar</button>'
      + '<div id="espera-' + esc(id) + '" style="margin-top:9px"></div>'
      + '</div></div>';
  }
  alvo.innerHTML = html;

  for (var k in PRODUTOS) {
    if (!Object.prototype.hasOwnProperty.call(PRODUTOS, k)) continue;
    var caixa = byId('espera-' + k);
    if (!caixa) continue;
    caixa.innerHTML = '<div class="espera">'
      + '<input id="zap-' + esc(k) + '" inputmode="tel" maxlength="16" placeholder="WhatsApp se faltar">'
      + '<button class="botao secundario" style="width:auto;padding:9px 13px;font-size:10px" onclick="avisar(\'' + esc(k) + '\')">Avisar</button>'
      + '</div>';
  }
}

function montarKits() {
  var alvo = byId('kits');
  if (!alvo) return;
  var html = '';
  for (var k in KITS) {
    if (!Object.prototype.hasOwnProperty.call(KITS, k)) continue;
    html += '<div class="kit">'
      + '<p class="nome">' + esc(KITS[k].nome) + '</p>'
      + '<p class="valor">' + formatar(KITS[k].preco) + '</p>'
      + '<p class="eco">sai a ' + formatar(KITS[k].preco / KITS[k].g) + ' o grama</p>'
      + '<button class="botao secundario" onclick="adicionarKit(\'' + esc(k) + '\')">Levar</button>'
      + '</div>';
  }
  alvo.innerHTML = html;
}

/* ---------- carrinho ---------- */

function carregar() {
  var c = ler(CHAVE, []);
  if (!Array.isArray(c)) { cart = []; return; }
  cart = c.filter(function (it) {
    return it && typeof it.id === 'string' && PRODUTOS[it.id] && Number(it.g) > 0;
  });
}

function salvar() { gravar(CHAVE, cart); }

function alternarCarrinho() {
  var el = byId('carrinho');
  if (el) el.classList.toggle('aberta');
  somClique();
}

function adicionar(id) {
  var p = PRODUTOS[id];
  if (!p) return;
  var campo = byId('q-' + id);
  var g = Math.max(p.min, Number(campo && campo.value) || p.min);

  for (var i = 0; i < cart.length; i++) {
    if (cart[i].id === id && !cart[i].brinde && !cart[i].kit) {
      cart[i].g += g; somAdicionar(); salvar(); render(); return;
    }
  }
  cart.push({ id: id, g: g });
  somAdicionar(); salvar(); render();
}

function adicionarGramas(id, g) {
  var p = PRODUTOS[id];
  if (!p) return;
  var q = Math.max(p.min, Math.round(g / p.passo) * p.passo);
  for (var i = 0; i < cart.length; i++) {
    if (cart[i].id === id && !cart[i].brinde && !cart[i].kit) {
      cart[i].g += q; somAdicionar(); salvar(); render(); return;
    }
  }
  cart.push({ id: id, g: q });
  somAdicionar(); salvar(); render();
}

function adicionarKit(k) {
  if (!KITS[k]) return;
  cart.push({ id: 'maconha', kit: k, g: KITS[k].g });
  somAdicionar(); salvar(); render();
}

function remover(i) {
  if (i < 0 || i >= cart.length) return;
  var itemRemovido = cart[i];
  cart.splice(i, 1);
  if (itemRemovido && itemRemovido.brinde && byId('amostraCheck')) {
    byId('amostraCheck').checked = false;
  }
  somClique(); salvar(); render();
}

function subtotalAtual() {
  var s = 0;
  for (var i = 0; i < cart.length; i++) {
    var it = cart[i];
    if (!it || it.brinde || !PRODUTOS[it.id]) continue;
    if (it.kit && KITS[it.kit]) s += KITS[it.kit].preco;
    else s += (Number(it.g) || 0) * PRODUTOS[it.id].precoG;
  }
  return s;
}

function temBrinde() {
  for (var i = 0; i < cart.length; i++) if (cart[i] && cart[i].brinde) return true;
  return false;
}

function consumo() {
  var m = 0, c = 0;
  for (var i = 0; i < cart.length; i++) {
    var it = cart[i];
    if (!it || it.brinde) continue;
    if (it.id === 'maconha') m += Number(it.g) || 0;
    if (it.id === 'mdma') c += Number(it.g) || 0;
  }
  return { maconha: m, mdma: c };
}

function calcularTotais() {
  var subtotal = subtotalAtual();
  var calculado = frete !== null || foraRegiao;
  var gratis = !foraRegiao && calculado && subtotal >= GRATIS_ACIMA;
  var taxa = !calculado || foraRegiao ? 0 : (gratis ? 0 : frete);
  var base = subtotal + taxa;
  var desc = Math.min(descontoCupom + descontoIndicacao, base);
  var total = Math.max(0, base - desc);

  var entregaTexto = '—';
  if (calculado) {
    if (foraRegiao) entregaTexto = 'a combinar no WhatsApp';
    else if (gratis) entregaTexto = 'grátis';
    else entregaTexto = formatar(taxa);
  }

  return {
    subtotal: subtotal,
    calculado: calculado,
    gratis: gratis,
    taxa: taxa,
    desc: desc,
    total: total,
    entregaTexto: entregaTexto
  };
}

function limpar() {
  cart = [];
  descontoCupom = 0;
  descontoIndicacao = 0;
  codigoIndicador = '';
  codigoPendente = '';
  var cup = byId('cupom');
  if (cup) cup.value = '';
  var chk = byId('amostraCheck');
  if (chk) chk.checked = false;
  salvar(); render();
}

function render() {
  var alvo = byId('itens');
  if (alvo) {
    var html = '';
    for (var i = 0; i < cart.length; i++) {
      var it = cart[i];
      if (!it || !PRODUTOS[it.id]) continue;
      var nome, preco;
      if (it.brinde) { nome = it.g + ' g de ' + PRODUTOS[it.id].nome + ' (amostra)'; preco = 'grátis'; }
      else if (it.kit && KITS[it.kit]) { nome = KITS[it.kit].nome; preco = formatar(KITS[it.kit].preco); }
      else {
        nome = it.g + ' ' + (PRODUTOS[it.id].unidade || 'g') + ' de ' + PRODUTOS[it.id].nome;
        preco = formatar(it.g * PRODUTOS[it.id].precoG);
      }

      html += '<div class="item"><span class="nome">' + esc(nome) + '</span>'
        + '<span class="preco">' + esc(preco) + '</span>'
        + '<button onclick="remover(' + i + ')" aria-label="remover">✕</button></div>';
    }
    alvo.innerHTML = html;
  }

  var t = calcularTotais();
  if (byId('subtotal')) byId('subtotal').textContent = formatar(t.subtotal);
  if (byId('entrega')) byId('entrega').textContent = t.entregaTexto;
  if (byId('total')) byId('total').textContent = formatar(t.total);
  if (byId('contador')) byId('contador').textContent = cart.length;
  if (byId('vazio')) byId('vazio').style.display = cart.length ? 'none' : 'block';
  if (byId('linhaDesconto')) byId('linhaDesconto').style.display = t.desc > 0 ? 'flex' : 'none';
  if (byId('desconto')) byId('desconto').textContent = '- ' + formatar(t.desc);

  atualizarLinks();
}

function calcularFrete() {
  var campoCep = byId('cep');
  var msg = byId('freteMsg');
  var cep = (campoCep && campoCep.value || '').replace(/\D/g, '');

  if (cep.length !== 8) {
    frete = null; foraRegiao = false; zonaFrete = ''; cepCalculado = '';
    if (msg) msg.textContent = 'CEP com 8 dígitos.';
    somErro(); render(); return;
  }

  var p5 = parseInt(cep.slice(0, 5), 10);
  var faixa = null;
  for (var i = 0; i < FAIXAS_FRETE.length; i++) {
    if (p5 >= FAIXAS_FRETE[i][0] && p5 <= FAIXAS_FRETE[i][1]) { faixa = FAIXAS_FRETE[i]; break; }
  }

  cepCalculado = cep.slice(0, 5) + '-' + cep.slice(5);
  if (!faixa) {
    foraRegiao = true;
    frete = 0;
    zonaFrete = 'Fora de Cabo Frio';
    if (msg) msg.textContent = 'Fora da região de Cabo Frio · frete a combinar no WhatsApp.';
    tocar(520, 0.09);
  } else {
    foraRegiao = false;
    zonaFrete = faixa[2];
    frete = faixa[3];
    if (msg) msg.textContent = zonaFrete + ' · entrega ' + formatar(frete) + (subtotalAtual() >= GRATIS_ACIMA ? ' (grátis acima de R$ 80)' : '');
    tocar(700, 0.09);
  }

  render();
}

/* ---------- cupom e indicação ---------- */

function aplicarCupom() {
  var campo = byId('cupom');
  var v = (campo && campo.value || '').trim().toUpperCase();
  if (!v || v === meuCodigo()) { somErro(); return; }

  if (v === ler(CHAVE_PREMIO, '')) {
    descontoCupom = INDICACAO_VALOR; tocar(760, 0.12); render(); return;
  }

  fetch(url('/api/cupom/' + encodeURIComponent(v)), { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (d && d.valido) { descontoCupom = CUPOM_VALOR; tocar(760, 0.12); }
      else { descontoCupom = 0; somErro(); }
      render();
    })
    .catch(function () {
      descontoCupom = API ? 0 : CUPOM_VALOR;
      if (!API) tocar(760, 0.12);
      else somErro();
      render();
    });
}

function aplicarIndicacao() {
  var campo = byId('indicacao');
  var v = (campo && campo.value || '').trim().toUpperCase();
  if (!v || v === meuCodigo()) { somErro(); return; }
  descontoIndicacao = INDICACAO_VALOR;
  codigoIndicador = v;
  tocar(680, 0.1);
  render();
}

/* ---------- amostra ---------- */

function marcarAmostra(ligado) {
  var usada = ler(CHAVE_AMOSTRA, false);
  var check = byId('amostraCheck');
  if (usada && ligado) { if (check) check.checked = false; return; }

  if (ligado) {
    if (!temBrinde()) cart.push({ id: 'maconha', g: 1, brinde: true });
    tocar(820, 0.1);
  } else {
    for (var i = 0; i < cart.length; i++) if (cart[i].brinde) { cart.splice(i, 1); break; }
    somClique();
  }
  salvar(); render();
}

function atualizarAmostra() {
  var usada = ler(CHAVE_AMOSTRA, false);
  var check = byId('amostraCheck');
  var estado = byId('amostraEstado');
  if (!check || !estado) return;
  if (usada) {
    check.checked = false;
    check.disabled = true;
    estado.innerHTML = '<p class="usada">Você já usou a amostra. <button class="liberar" onclick="liberarAmostra()">liberar</button></p>';
  } else {
    check.disabled = false;
    estado.innerHTML = '';
  }
}

function liberarAmostra() {
  gravar(CHAVE_AMOSTRA, false);
  atualizarAmostra();
}

/* ---------- baseados ---------- */

function calcularBaseado() {
  var campo = byId('calcG');
  var saida = byId('calcSaida');
  if (!campo || !saida) return;
  var g = Math.max(0, Number(campo.value) || 0);
  saida.textContent = Math.floor(g / 5);
}

/* ---------- quiz ---------- */

var quizPasso = 0;
var quizPeso = { freq: 1, vez: 1, divisao: 1, teto: null };

var QUIZ = [
  { pergunta: 'Com que frequência você fuma?', opcoes: [['Todo dia', 1.4], ['Algumas vezes na semana', 1], ['Só no fim de semana', 0.7], ['É a primeira vez', 0.5]] },
  { pergunta: 'Quanto você fuma por vez?', opcoes: [['Uma tragada', 0.5], ['Meio baseado', 2], ['Um baseado inteiro', 5], ['Mais de um', 8]] },
  { pergunta: 'Fuma sozinho?', opcoes: [['Sozinho', 1], ['Divido com uma pessoa', 1.6], ['Divido com duas ou mais', 2.2]] },
  { pergunta: 'Quanto quer gastar hoje?', opcoes: [['Até R$ 25', 5], ['Até R$ 45', 10], ['Até R$ 80', 20], ['Tanto faz', 15]] }
];

function montarQuiz() {
  var corpo = byId('quizCorpo');
  var barra = byId('quizBarra');
  var contaEl = byId('quizConta');
  if (!corpo || !barra || !contaEl) return;
  contaEl.textContent = 'Monta seu pedido · ' + (quizPasso + 1) + ' de ' + QUIZ.length;

  var b = '';
  for (var i = 0; i < QUIZ.length; i++) b += '<i class="' + (i <= quizPasso ? 'on' : '') + '"></i>';
  barra.innerHTML = b;

  var passo = QUIZ[quizPasso];
  var html = '<h3>' + esc(passo.pergunta) + '</h3><div class="quiz-opcoes">';
  for (var j = 0; j < passo.opcoes.length; j++) {
    html += '<button onclick="responderQuiz(' + j + ')">' + esc(passo.opcoes[j][0]) + '</button>';
  }
  html += '</div>';
  corpo.innerHTML = html;
}

function responderQuiz(i) {
  var passoAtual = QUIZ[quizPasso];
  if (!passoAtual || !passoAtual.opcoes[i]) return;
  var valor = passoAtual.opcoes[i][1];
  if (quizPasso === 0) quizPeso.freq = valor;
  else if (quizPasso === 1) quizPeso.vez = valor;
  else if (quizPasso === 2) quizPeso.divisao = valor;
  else quizPeso.teto = valor;

  somClique();
  quizPasso++;

  if (quizPasso < QUIZ.length) { montarQuiz(); return; }

  var bruto = quizPeso.vez * quizPeso.freq * quizPeso.divisao;
  var g = Math.round(bruto / 5) * 5;
  if (g < 5) g = 5;
  if (quizPeso.teto && g > quizPeso.teto) g = quizPeso.teto;
  if (g > 20) g = 20;

  byId('quizConta').textContent = 'Sua sugestão';
  byId('quizBarra').innerHTML = '';
  byId('quizCorpo').innerHTML =
    '<div class="quiz-resultado">'
    + '<span class="g">' + g + ' g</span>'
    + '<p>Dá ' + Math.floor(g / 5) + ' baseado(s) e sai por ' + formatar(g * PRODUTOS.maconha.precoG) + '.</p>'
    + '<div class="acoes">'
    + '<button class="botao" onclick="adicionarGramas(\'maconha\', ' + g + ')">Adicionar ' + g + ' g</button>'
    + '<button class="refazer" onclick="refazerQuiz()">refazer</button>'
    + '</div></div>';
  tocar(760, 0.14);
}

function refazerQuiz() {
  quizPasso = 0;
  quizPeso = { freq: 1, vez: 1, divisao: 1, teto: null };
  montarQuiz();
}

/* ---------- guia / barra / doação / perfil ---------- */

function trocarAba(nome) {
  var abas = ['pedir', 'ler', 'ficha'];
  for (var i = 0; i < abas.length; i++) {
    var a = byId('aba-' + abas[i]);
    var p = byId('painel-' + abas[i]);
    var on = abas[i] === nome;
    if (a) a.setAttribute('aria-selected', on ? 'true' : 'false');
    if (p) { if (on) p.removeAttribute('hidden'); else p.setAttribute('hidden', ''); }
  }
  somClique();
}

function abrirBarra() {
  var b = byId('barraAnon');
  if (!b) return;
  b.removeAttribute('hidden');
  document.documentElement.style.setProperty('--alt-barra', b.offsetHeight + 'px');
}

function fecharBarra() {
  var b = byId('barraAnon');
  if (b) b.setAttribute('hidden', '');
  document.documentElement.style.setProperty('--alt-barra', '0px');
  gravar(CHAVE_BARRA, true);
}

function irFaq() {
  var faq = byId('faq');
  if (faq) faq.scrollIntoView({ behavior: 'smooth' });
  var primeiro = document.querySelector('#faq details');
  if (primeiro) primeiro.open = true;
  fecharBarra();
}

function copiarPix() {
  var el = byId('pixChave');
  if (!el) return;
  var chave = el.textContent.trim();
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(chave).catch(function () {});
  tocar(760, 0.12);
}

function montarPerfil() {
  var p = ler(CHAVE_PERFIL, {});
  if (byId('pNome')) byId('pNome').value = p.nome || '';
  if (byId('pZap')) byId('pZap').value = p.zap || '';
  if (byId('perfil')) byId('perfil').classList.add('mostrar');
}

function salvarPerfil() {
  var z = byId('pZap');
  if (z) mascaraZap(z);
  gravar(CHAVE_PERFIL, {
    nome: (byId('pNome') && byId('pNome').value || '').trim(),
    zap: (z && z.value || '').trim()
  });
  atualizarLinks();
}

function mascaraZap(el) {
  if (!el) return;
  var v = el.value.replace(/\D/g, '').slice(0, 11);
  el.value = v.length > 6 ? '(' + v.slice(0, 2) + ') ' + v.slice(2, 7) + '-' + v.slice(7) : v;
}

/* ---------- ranking / diário / avaliações / espera ---------- */

function carregarRanking() {
  var alvo = byId('listaRanking');
  if (!alvo) return;
  fetch(url('/api/ranking'), { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : []; })
    .then(function (lista) {
      if (!Array.isArray(lista)) lista = [];
      for (var i = 0; i < DESTAQUES.length && lista.length < 3; i++) {
        if (!lista.some(function (x) { return x.nome === DESTAQUES[i].nome; })) lista.push(DESTAQUES[i]);
      }
      if (!lista.length) { alvo.innerHTML = '<p class="rank-vazio">Ninguém no ranking ainda.</p>'; return; }
      var html = '';
      for (var j = 0; j < lista.length; j++) {
        html += '<div class="rank-item"><span class="pos">' + (j + 1) + '</span><span>' + esc(lista[j].nome) + '</span><span class="g">' + esc(lista[j].g) + ' g</span></div>';
      }
      alvo.innerHTML = html;
    }).catch(function () {});
}

function carregarDiario() {
  var alvo = byId('listaDiario');
  if (!alvo) return;
  fetch(url('/api/diario'), { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : []; })
    .then(function (lista) {
      if (!Array.isArray(lista) || !lista.length) { alvo.innerHTML = '<p class="rank-vazio">Nada registrado ainda.</p>'; return; }
      var html = '';
      for (var i = 0; i < lista.length; i++) {
        html += '<div class="diario-item"><span class="quando">' + esc(lista[i].quando || '') + '</span><p>' + esc(lista[i].texto) + '</p></div>';
      }
      alvo.innerHTML = html;
    }).catch(function () {});
}

function nota(n) {
  notaAtual = n;
  var est = byId('estrelas');
  if (!est) return;
  var b = est.querySelectorAll('button');
  for (var i = 0; i < b.length; i++) b[i].className = i < n ? 'on' : '';
  somClique();
}

function enviarAval() {
  var texto = (byId('comentario') && byId('comentario').value || '').trim();
  var pedido = (byId('pedidoAval') && byId('pedidoAval').value || '').trim().toUpperCase();
  if (!notaAtual) { alert('Escolha uma nota.'); return; }
  if (texto.length < 3) { alert('Escreva um comentário.'); return; }

  var trava = parseInt(localStorage.getItem(CHAVE_AVAL_TRAVA) || '0', 10);
  if (Date.now() - trava < 30000) { alert('Espere 30 segundos entre uma avaliação e outra.'); return; }

  var lista = ler(CHAVE_AVAL, []);
  if (!Array.isArray(lista)) lista = [];
  lista.unshift({ n: notaAtual, t: texto, d: Date.now() });
  gravar(CHAVE_AVAL, lista.slice(0, 40));
  try { localStorage.setItem(CHAVE_AVAL_TRAVA, String(Date.now())); } catch (e) {}

  fetch(url('/api/avaliacoes'), {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nota: notaAtual, texto: texto, pedido: pedido })
  }).catch(function () {});

  if (byId('comentario')) byId('comentario').value = '';
  if (byId('pedidoAval')) byId('pedidoAval').value = '';
  notaAtual = 0;
  var est = byId('estrelas');
  if (est) {
    var b = est.querySelectorAll('button');
    for (var i = 0; i < b.length; i++) b[i].className = '';
  }
  tocar(800, 0.14);
  carregarAval();
  darPremio();
}

function darPremio() {
  var cod = 'AVAL' + Math.floor(100 + Math.random() * 900);
  gravar(CHAVE_PREMIO, cod);
  if (byId('premioCod')) byId('premioCod').textContent = cod;
  if (byId('caixaPremio')) byId('caixaPremio').removeAttribute('hidden');
}

function copiarPremio() {
  var cod = byId('premioCod') ? byId('premioCod').textContent : '';
  var campo = byId('cupom');
  if (campo && cod) { campo.value = cod; descontoCupom = INDICACAO_VALOR; render(); }
  if (navigator.clipboard && navigator.clipboard.writeText && cod) navigator.clipboard.writeText(cod).catch(function () {});
  tocar(760, 0.12);
}

function pintarAval(lista) {
  var alvo = byId('listaAval');
  if (!alvo) return;
  if (!Array.isArray(lista) || !lista.length) { alvo.innerHTML = '<p class="rank-vazio">Sem avaliações ainda.</p>'; return; }
  var html = '';
  for (var i = 0; i < lista.length; i++) {
    var a = lista[i];
    html += '<div class="aval"><span class="quem">' + esc(a.nome || 'Cliente') + '</span> '
      + (a.verificado ? '<span class="selo">compra verificada</span>' : '')
      + '<p>' + esc(a.texto) + '</p></div>';
  }
  alvo.innerHTML = html;
}

function carregarAval() {
  if (!byId('listaAval')) return;
  fetch(url('/api/avaliacoes'), { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : []; })
    .then(function (lista) {
      if (Array.isArray(lista) && lista.length) pintarAval(lista);
      else byId('listaAval').innerHTML = '<p class="rank-vazio">Sem avaliações ainda.</p>';
    }).catch(function () {});
}

function avisar(id) {
  if (!PRODUTOS[id]) return;
  var campo = byId('zap-' + id);
  var caixa = byId('espera-' + id);
  var zap = ((campo && campo.value) || '').replace(/\D/g, '');
  if (zap.length < 10) { if (campo) { campo.style.borderColor = 'var(--coral)'; campo.focus(); } return; }

  var msg = 'Quero ser avisado quando ' + PRODUTOS[id].nome + ' voltar ao estoque na Cabo Brisa.' + NL + NL + 'Meu WhatsApp: ' + zap;
  window.location.href = 'https://wa.me/' + MEU_WHATS + '?text=' + encodeURIComponent(msg);

  var lista = ler(CHAVE_ESPERA, []);
  if (!Array.isArray(lista)) lista = [];
  if (lista.indexOf(id) < 0) { lista.push(id); gravar(CHAVE_ESPERA, lista); }
  if (caixa) caixa.innerHTML = '<span class="ok">Anotado. Te chamo quando chegar.</span>';
}

function restaurarEspera() {
  var lista = ler(CHAVE_ESPERA, []);
  if (!Array.isArray(lista)) return;
  for (var i = 0; i < lista.length; i++) {
    var c = byId('espera-' + lista[i]);
    if (c) c.innerHTML = '<span class="ok">Você já está na lista.</span>';
  }
}

/* ---------- pedido ---------- */

function gerarCodigo() {
  var l = 'ABCDEFGHJKLMNPQRSTUVWXYZ', n = '23456789', a = '';
  for (var i = 0; i < 3; i++) a += l.charAt(Math.floor(Math.random() * l.length));
  for (var j = 0; j < 2; j++) a += n.charAt(Math.floor(Math.random() * n.length));
  return a;
}

function dadosEntrega() {
  return {
    rua: (byId('rua') && byId('rua').value || '').trim(),
    numero: (byId('numero') && byId('numero').value || '').trim(),
    bairro: (byId('bairro') && byId('bairro').value || '').trim(),
    complemento: (byId('complemento') && byId('complemento').value || '').trim(),
    referencia: (byId('referencia') && byId('referencia').value || '').trim()
  };
}

function enderecoTexto() {
  var d = dadosEntrega();
  var e = d.rua + ', ' + d.numero;
  if (d.complemento) e += ' — ' + d.complemento;
  e += ' · ' + (d.bairro || zonaFrete || 'Cabo Frio');
  if (d.referencia) e += ' · ref.: ' + d.referencia;
  return e;
}

function linhaItem(it) {
  if (!it || !PRODUTOS[it.id]) return '';
  if (it.brinde) return '• ' + numero(it.g) + ' g de ' + PRODUTOS[it.id].nome + ' — AMOSTRA GRÁTIS (primeira compra)';
  if (it.kit && KITS[it.kit]) return '• ' + KITS[it.kit].nome + ' — ' + formatar(KITS[it.kit].preco);
  return '• ' + numero(it.g) + ' ' + (PRODUTOS[it.id].unidade || 'g') + ' de ' + PRODUTOS[it.id].nome + ' — ' + formatar(it.g * PRODUTOS[it.id].precoG);
}

function textoPedido(codigo) {
  var t = calcularTotais();
  var cepVal = (byId('cep') && byId('cep').value) || cepCalculado || '—';

  var l = ['*Cabo Brisa* — pedido ' + codigo, ''];
  for (var j = 0; j < cart.length; j++) {
    var linha = linhaItem(cart[j]);
    if (linha) l.push(linha);
  }
  l.push('');
  l.push('Produtos: ' + formatar(t.subtotal));
  l.push('Entrega: ' + t.entregaTexto + (zonaFrete ? ' (' + zonaFrete + ')' : ''));
  if (t.desc > 0) l.push('Desconto: - ' + formatar(t.desc));
  l.push('*Total: ' + formatar(t.total) + '*');
  if (codigoIndicador) l.push('Indicado por: ' + codigoIndicador);
  l.push('');
  l.push('CEP: ' + cepVal);
  l.push('Endereço: ' + enderecoTexto());
  l.push('');
  l.push('Pago no Pix, envio o comprovante.');
  l.push('Acompanhar: cabostore.de/pedido.html?t=' + codigo);
  return l.join(NL);
}

function atualizarLinks() {
  if (navegando) return;
  var aWa = byId('btnWhats');
  var aTg = byId('btnTelegram');
  if (!aWa || !aTg) return;

  if (!cart.length) {
    codigoPendente = '';
    aWa.setAttribute('href', '#');
    aTg.setAttribute('href', '#');
    return;
  }
  if (!codigoPendente) codigoPendente = gerarCodigo();

  var enc = encodeURIComponent(textoPedido(codigoPendente));
  aWa.setAttribute('href', 'https://wa.me/' + MEU_WHATS + '?text=' + enc);
  aTg.setAttribute('href', 'https://t.me/' + MEU_TELEGRAM + '?text=' + enc);
}

function validarPedido() {
  if (!cart.length) { alert('Seu pedido está vazio.'); somErro(); return false; }

  var t = calcularTotais();
  if (!temBrinde() && t.subtotal < MINIMO) {
    alert('O pedido mínimo é de ' + formatar(MINIMO) + ' em produto. Faltam ' + formatar(MINIMO - t.subtotal) + '.');
    somErro(); return false;
  }
  if (!t.calculado) {
    alert('Calcule o frete pelo CEP antes de enviar.');
    if (byId('cep')) byId('cep').focus();
    somErro(); return false;
  }

  var d = dadosEntrega();
  if (!d.rua || !d.numero || !d.bairro) {
    alert('Preencha rua, número e bairro.');
    var alvo = byId(!d.rua ? 'rua' : !d.numero ? 'numero' : 'bairro');
    if (alvo) alvo.focus();
    somErro(); return false;
  }
  return true;
}

function cliqueCheckout(ev) {
  var a = ev.currentTarget;
  if (a.getAttribute('href') === '#' || !cart.length) { ev.preventDefault(); validarPedido(); return; }
  if (!validarPedido()) { ev.preventDefault(); return; }
  confirmarPedido();
}

function confirmarPedido() {
  var codigo = codigoPendente || gerarCodigo();
  var endereco = enderecoTexto();
  var temAmostra = temBrinde();
  var cons = consumo();
  var t = calcularTotais();
  var cupomUsado = ((byId('cupom') && byId('cupom').value) || '').trim().toUpperCase();
  var indicador = codigoIndicador;
  var cepUsado = ((byId('cep') && byId('cep').value) || cepCalculado || '').trim();
  var itensTexto = cart.map(linhaItem).filter(Boolean);
  var nomeCliente = ((byId('pNome') && byId('pNome').value) || '').trim();
  var zapCliente = ((byId('pZap') && byId('pZap').value) || '').trim();

  codigoAtual = codigo;
  enderecoAtual = endereco;
  navegando = true;

  if (byId('codigo')) byId('codigo').textContent = codigo;
  if (byId('confirmacao')) byId('confirmacao').classList.add('mostrar');

  if (byId('btnComprovante')) {
    byId('btnComprovante').setAttribute('href',
      'https://wa.me/' + MEU_WHATS + '?text=' +
      encodeURIComponent('Comprovante do pedido ' + codigo + NL + 'Segue o print do Pix.'));
  }

  if (temAmostra) gravar(CHAVE_AMOSTRA, true);
  limpar();
  atualizarAmostra();

  if (descontoCupom > 0 && remoto && cupomUsado) {
    fetch(url('/api/cupom/usar'), {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ codigo: cupomUsado })
    }).catch(function () {});
  }

  if (byId('confirmacao')) byId('confirmacao').scrollIntoView({ behavior: 'smooth' });
  tocar(700, 0.12);

  if (remoto) {
    fetch(url('/api/pedido'), {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        maconha: cons.maconha, cocaina: cons.mdma, amostra: temAmostra,
        endereco: endereco, cep: cepUsado, bairro: zonaFrete, fora_regiao: foraRegiao,
        frete: t.taxa, cupom: cupomUsado, indicacao: indicador,
        total: t.total, nome: nomeCliente, zap: zapCliente,
        itens: itensTexto, pagamento: 'Pix'
      })
    }).then(function (r) {
      if (r.status === 409) {
        return r.json().then(function (d) {
          ESTOQUE.maconha = Number(d.maconha) || 0;
          ESTOQUE.mdma = Number(d.cocaina) || 0;
          render();
          alert('Alguém pediu antes e o estoque mudou. Confere o carrinho.');
        });
      }
    }).catch(function () {});
  }

  setTimeout(function () { navegando = false; }, 3000);
}

function copiarEntrega() {
  var msg = byId('confMsg');
  var texto = 'Entrega Cabo Brisa' + NL + NL + 'Endereço: ' + enderecoAtual + NL + 'Pedido: ' + codigoAtual
    + NL + NL + 'Confira o número na porta antes de entregar. O motorista não espera.';

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(texto).then(function () {
      if (msg) msg.textContent = 'Endereço copiado. Cola no 99.';
    }).catch(function () { if (msg) msg.textContent = texto; });
  } else if (msg) {
    msg.textContent = texto;
  }
}

/* ---------- conta ---------- */

function meuCodigo() {
  var c = ler(CHAVE_MEU, '');
  if (c) return c;
  var n = 'CB' + Math.floor(1000 + Math.random() * 9000);
  gravar(CHAVE_MEU, n);
  var alvo = byId('meuCodigo');
  if (alvo) alvo.textContent = n;
  return n;
}

function linkIndicacao() { return location.origin + '/?ref=' + meuCodigo(); }

function copiarLink() {
  var msg = byId('msgInd');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(linkIndicacao()).then(function () {
      if (msg) msg.textContent = 'Link copiado.';
    }).catch(function () { if (msg) msg.textContent = linkIndicacao(); });
  } else if (msg) {
    msg.textContent = linkIndicacao();
  }
}

function compartilhar() {
  var t = 'Pega aí na Cabo Brisa, entrega na porta em Cabo Frio. Usa meu código ' + meuCodigo() + ' e ganha R$ 2: ' + linkIndicacao();
  window.location.href = 'https://wa.me/?text=' + encodeURIComponent(t);
}

function aplicarModoContaUI() {
  var criar = modoConta === 'criar';
  if (byId('modalTitulo')) byId('modalTitulo').textContent = criar ? 'Criar conta' : 'Entrar';
  if (byId('btnEntrar')) byId('btnEntrar').textContent = criar ? 'Criar' : 'Entrar';
  if (byId('btnTroca')) byId('btnTroca').textContent = criar ? 'Já tenho conta' : 'Criar conta';
  if (byId('camposExtra')) byId('camposExtra').style.display = criar ? 'block' : 'none';
  if (byId('contaMsg')) byId('contaMsg').textContent = '';
}

function abrirConta(modoInicial) {
  modoConta = modoInicial === 'criar' ? 'criar' : 'entrar';
  aplicarModoContaUI();
  if (byId('modalConta')) byId('modalConta').classList.add('aberto');
  somClique();
}

function fecharConta() {
  if (byId('modalConta')) byId('modalConta').classList.remove('aberto');
  if (byId('contaMsg')) byId('contaMsg').textContent = '';
}

function trocarModo() {
  modoConta = modoConta === 'entrar' ? 'criar' : 'entrar';
  aplicarModoContaUI();
  somClique();
}

function entrar() {
  var email = ((byId('cEmail') && byId('cEmail').value) || '').trim();
  var senha = (byId('cSenha') && byId('cSenha').value) || '';
  var aviso = byId('contaMsg');
  if (!email || senha.length < 6) {
    if (aviso) aviso.textContent = 'E-mail e senha de 6 dígitos no mínimo.';
    somErro();
    return;
  }

  var corpo = { email: email, senha: senha };
  if (modoConta === 'criar') {
    corpo.nome = ((byId('cNome') && byId('cNome').value) || '').trim();
    corpo.zap = ((byId('cZap') && byId('cZap').value) || '').trim();
    corpo.indicacao = ((byId('indicacao') && byId('indicacao').value) || '').trim();
  }

  var rota = modoConta === 'criar' ? '/api/cadastro' : '/api/entrar';
  if (aviso) aviso.textContent = '';

  fetch(url(rota), {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo)
  }).then(function (r) {
    return r.text().then(function (txt) {
      var d = {};
      try { d = txt ? JSON.parse(txt) : {}; } catch (e) { d = {}; }
      return { ok: r.ok, status: r.status, d: d };
    });
  }).then(function (res) {
    if (!res.ok) {
      if (aviso) {
        aviso.textContent = res.d.erro || res.d.message ||
          (modoConta === 'entrar' ? 'Não deu pra entrar. Confira e-mail e senha.' : 'Não deu pra criar a conta agora.');
      }
      somErro();
      return;
    }
    conta = res.d.usuario || res.d.user || { email: email };
    if (byId('btnConta')) byId('btnConta').textContent = conta && conta.nome ? conta.nome.split(' ')[0] : 'Conta';
    fecharConta();
    tocar(780, 0.12);
  }).catch(function () {
    if (aviso) aviso.textContent = 'Servidor fora.';
    somErro();
  });
}

function sairConta() {
  conta = null;
  if (byId('btnConta')) byId('btnConta').textContent = 'Entrar';
  fetch(url('/api/sair'), { method: 'POST', credentials: 'include' }).catch(function () {});
}

/* ---------- chat ---------- */

function alternarChat() {
  var j = byId('chatJanela');
  if (!j) return;
  j.classList.toggle('aberta');
  if (j.classList.contains('aberta')) {
    abrirChat();
    if (byId('chatTexto')) byId('chatTexto').focus();
  } else {
    clearInterval(chatTimer);
    chatTimer = null;
  }
  somClique();
}

function iniciarPollingChat() {
  clearInterval(chatTimer);
  buscarChat();
  chatTimer = setInterval(buscarChat, 2500);
}

function abrirChat() {
  if (!chatId) {
    var salvo = localStorage.getItem(CHAVE_CHAT);
    if (salvo) chatId = salvo;
  }
  if (chatId) {
    iniciarPollingChat();
    return;
  }
  fetch(url('/api/chat/abrir'), { method: 'POST', credentials: 'include' })
    .then(function (r) { return r.json(); })
    .then(function (d) {
      chatId = d && (d.chave || d.id);
      if (!chatId) return;
      try { localStorage.setItem(CHAVE_CHAT, String(chatId)); } catch (e) {}
      iniciarPollingChat();
    }).catch(function () {});
}

function buscarChat() {
  if (!chatId) return;
  fetch(url('/api/chat/' + encodeURIComponent(chatId) + '?desde=' + encodeURIComponent(chatUltimo)), { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (lista) {
      if (!Array.isArray(lista)) return;
      var corpo = byId('chatCorpo');
      if (!corpo) return;
      var adicionou = false;
      for (var i = 0; i < lista.length; i++) {
        var m = lista[i];
        if (!m) continue;
        var chaveMsg = m.id != null ? String(m.id) : '';
        if (chaveMsg && chatVistos[chaveMsg]) continue;
        if (chaveMsg) chatVistos[chaveMsg] = true;
        var d = document.createElement('div');
        d.className = 'chat-msg ' + (m.de === 'loja' ? 'loja' : 'cliente');
        d.textContent = m.texto || '';
        corpo.appendChild(d);
        if (typeof m.id === 'number' && m.id > chatUltimo) chatUltimo = m.id;
        adicionou = true;
      }
      if (adicionou) { corpo.scrollTop = corpo.scrollHeight; tocar(560, 0.07); }
    }).catch(function () {});
}

function enviarChat() {
  var campo = byId('chatTexto');
  var texto = ((campo && campo.value) || '').trim();
  if (!texto || !chatId) return;
  campo.value = '';
  fetch(url('/api/chat/' + encodeURIComponent(chatId)), {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texto: texto })
  }).then(buscarChat).catch(function () {});
  somClique();
}

/* ---------- easter egg / estado / inspeção ---------- */

var konami = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
var konamiPos = 0;

document.addEventListener('keydown', function (e) {
  var tecla = e.key && e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (tecla === konami[konamiPos]) {
    konamiPos++;
    if (konamiPos === konami.length) { konamiPos = 0; abrirEgg(); }
  } else konamiPos = 0;
});

function abrirEgg() {
  var c = 'EGG' + Math.floor(100 + Math.random() * 900);
  if (byId('eggCod')) byId('eggCod').textContent = c;
  if (byId('eggCaixa')) byId('eggCaixa').classList.add('aberto');
  gravar(CHAVE_CUPOM, c);
  tocar(880, 0.2);
}

function fecharEgg() { if (byId('eggCaixa')) byId('eggCaixa').classList.remove('aberto'); }

function telaForaDoAr() {
  if (byId('foraDoAr')) return;
  var d = document.createElement('div');
  d.id = 'foraDoAr';
  d.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#0a0b0d;color:#e9e5db;'
    + 'display:flex;flex-direction:column;align-items:center;justify-content:center;'
    + 'gap:10px;text-align:center;padding:24px;font-family:ui-monospace,monospace';
  d.innerHTML = '<span style="font-size:10px;letter-spacing:.3em;opacity:.45">CABO BRISA</span>'
    + '<b style="font-size:21px;letter-spacing:.06em;color:#b8f04a">SITE FORA DO AR</b>'
    + '<p style="font-size:13px;opacity:.55;max-width:280px;margin:0">Os dados foram apagados. Voltamos em breve.</p>';
  document.body.appendChild(d);
}

function sincronizar() {
  fetch(url('/api/estado'), { cache: 'no-store', credentials: 'include' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (!d) return;
      if (d.noAr) { telaForaDoAr(); return; }
      remoto = true;
      if (d.estoque) {
        ESTOQUE.maconha = Number(d.estoque.maconha) || 0;
        ESTOQUE.mdma = Number(d.estoque.cocaina) || 0;
      }
      if (d.usuario) {
        conta = d.usuario;
        if (byId('btnConta')) byId('btnConta').textContent = conta.nome ? conta.nome.split(' ')[0] : 'Conta';
      }
    }).catch(function () { remoto = false; });
}

function vigiarInspecao() {
  var alvo = byId('travaInspecao');
  if (!alvo) return;
  alvo.style.removeProperty('display');
}

/* ---------- início ---------- */

if (byId('btnWhats')) byId('btnWhats').addEventListener('click', cliqueCheckout);
if (byId('btnTelegram')) byId('btnTelegram').addEventListener('click', cliqueCheckout);
if (byId('cZap')) byId('cZap').addEventListener('input', function () { mascaraZap(this); });

if (ler(CHAVE_SOM, true) === false) {
  somLigado = false;
  if (byId('btnSom')) byId('btnSom').textContent = 'Mudo';
}

aplicarModoContaUI();
carregar();
montarCards();
montarKits();
montarPerfil();
atualizarAmostra();
calcularBaseado();
montarQuiz();
meuCodigo();
render();
carregarRanking();
carregarDiario();
carregarAval();
restaurarEspera();
sincronizar();
vigiarInspecao();
montarTablete();
ligarAbertura();
animarEntrada();
parallaxAbertura();

var ref = new URLSearchParams(location.search).get('ref');
if (ref && byId('indicacao')) byId('indicacao').value = ref.toUpperCase();

setTimeout(function () {
  if (!ler(CHAVE_BARRA, false)) abrirBarra();
}, 6000);

setInterval(sincronizar, 30000);

document.addEventListener('click', function () { if (!audioCtx) iniciarAmbiente(); }, { once: true });
document.addEventListener('visibilitychange', function () {
  var a = byId('ambiente');
  if (!a) return;
  if (document.hidden) a.pause();
  else if (somLigado) a.play().catch(function () {});
});

/* Guardas de compatibilidade para o bloco de neon caso não existam no HTML/JS externo */
var introActive = typeof introActive === 'boolean' ? introActive : false;
var neon = (typeof neon === 'object' && neon) || {
  cactus: 0,
  entrega: 0,
  letters: [0, 0, 0, 0, 0, 0, 0, 0, 0]
};
if (!Array.isArray(neon.letters) || neon.letters.length < 9) {
  neon.letters = [0, 0, 0, 0, 0, 0, 0, 0, 0];
}
var applyNeon = typeof applyNeon === 'function' ? applyNeon : function () {};

/* ---------- Neon falhando com realismo ----------
   Falha irregular, de vez em quando, sem ritmo certo: às vezes o
   cacto (com o reflexo verde junto), às vezes só uma letra
   enfraquece e volta, raramente o nome todo. O "entrega" da
   vitrine falha separado, em outro momento — nunca junto. */
function rand(a, b) { return a + Math.random() * (b - a); }
var flickerBusy = false, entregaBusy = false;

/* passos [esperaMs, quantoApaga]; termina sempre aceso */
function dipSteps(maxOff, pulses) {
  var steps = [];
  for (var i = 0; i < pulses; i++) {
    steps.push([i ? rand(35, 95) : 0, rand(maxOff * 0.6, maxOff)]);
    steps.push([rand(35, 120), rand(0, 0.15)]);
  }
  steps.push([rand(20, 60), 0]);
  return steps;
}
function playSteps(setter, steps, done) {
  var at = 0;
  steps.forEach(function (s) {
    at += s[0];
    var v = s[1], when = at;
    /* falha de ambiente nunca briga com a introdução */
    setTimeout(function () { if (!introActive) setter(v); }, when);
  });
  setTimeout(function () {
    if (!introActive) setter(0);
    if (done) done();
  }, at + 60);
}
function pickLetter() {
  var weights = [1, 2.2, 1, 1, 1, 1, 0.7, 1, 2.2]; /* os A's falham mais */
  var total = 0, i;
  for (i = 0; i < 9; i++) total += weights[i];
  var r = Math.random() * total;
  for (i = 0; i < 9; i++) { r -= weights[i]; if (r <= 0) return i; }
  return 8;
}
function scheduleMain(delay) { setTimeout(mainFlicker, delay); }
function mainFlicker() {
  if (document.hidden || introActive) { scheduleMain(3000); return; }
  if (entregaBusy) { scheduleMain(rand(700, 1400)); return; }
  flickerBusy = true;
  var done = function () {
    flickerBusy = false;
    scheduleMain(rand(4500, 11000));
  };
  var r = Math.random();
  if (r < 0.42) {
    /* cacto falha; o reflexo na rua acompanha (applyNeon) */
    var pulses = Math.random() < 0.55 ? 1 : (Math.random() < 0.7 ? 2 : 3);
    playSteps(function (v) { neon.cactus = v; applyNeon(); },
      dipSteps(rand(0.55, 0.95), pulses), done);
  } else if (r < 0.84) {
    /* só uma letra enfraquece e volta */
    var idx = pickLetter();
    var steps = Math.random() < 0.45
      ? [[0, rand(0.38, 0.68)], [rand(160, 420), rand(0.18, 0.42)], [rand(70, 160), 0]]
      : dipSteps(rand(0.45, 0.8), Math.random() < 0.6 ? 1 : 2);
    playSteps(function (v) { neon.letters[idx] = v; applyNeon(); }, steps, done);
  } else {
    /* nome todo dá um soluço curto */
    playSteps(function (v) {
      for (var i = 0; i < 9; i++) neon.letters[i] = v;
      applyNeon();
    }, dipSteps(rand(0.35, 0.62), Math.random() < 0.5 ? 1 : 2), done);
  }
}
function scheduleEntrega(delay) { setTimeout(entregaFlicker, delay); }
function entregaFlicker() {
  if (document.hidden || introActive) { scheduleEntrega(3000); return; }
  if (flickerBusy) { scheduleEntrega(rand(700, 1400)); return; }
  entregaBusy = true;
  playSteps(function (v) { neon.entrega = v; applyNeon(); },
    dipSteps(rand(0.5, 0.9), Math.random() < 0.6 ? 2 : 3),
    function () {
      entregaBusy = false;
      scheduleEntrega(rand(7000, 15000));
    });
}

if (typeof enterWaiting === 'function') enterWaiting();
scheduleMain(rand(3500, 6000));
scheduleEntrega(rand(6000, 10000));
