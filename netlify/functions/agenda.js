// Gera o calendário (.ics) da banda: ensaio + culto de cada domingo, com o repertório na descrição.
// Fonte dos dados: Apps Script (?action=dados) se APPS_SCRIPT_URL estiver definida; senão, as planilhas publicadas.

const CSV_CULTOS = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vS9PvhKg7QA7nAUXvDm3sz2d7PfD1RBL-oJb-1ML1bLzS3onWoUQowJtWdMGlvVJ_Y51CRr8W84ntcV/pub?gid=541921551&single=true&output=csv';
const FUSO = 'America/Toronto';
const ENSAIO_PADRAO = '09:00';
const CULTO_PADRAO = '10:30';
const CULTO_DURACAO_MIN = 90;
const SEMANAS_ATRAS = 4;
const SEMANAS_A_FRENTE = 12;

// ── CSV (aceita aspas e quebras de linha dentro das células) ──
function parseCSV(txt) {
  const rows = []; let row = [], v = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i], n = txt[i + 1];
    if (q) {
      if (c === '"' && n === '"') { v += '"'; i++; }
      else if (c === '"') q = false;
      else v += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(v); v = ''; }
    else if (c === '\n') { row.push(v); rows.push(row); row = []; v = ''; }
    else if (c !== '\r') v += c;
  }
  if (v !== '' || row.length) { row.push(v); rows.push(row); }
  return rows;
}

function dataBRparaYmd(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec((s || '').trim());
  if (!m) return '';
  const ano = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return ano + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
}

function cultosDoCSV(txt) {
  const rows = parseCSV(txt).slice(1);
  const mapa = {};
  rows.forEach(r => {
    const d = dataBRparaYmd(r[0]);
    const nome = (r[1] || '').trim();
    if (!d || !nome || nome === '-') return;
    if (!mapa[d]) mapa[d] = { data: d, ministro: (r[3] || '').trim(), musicas: [] };
    mapa[d].musicas.push({ nome, tom: (r[2] || '').trim() });
  });
  return Object.values(mapa);
}

async function carregarDados() {
  const url = process.env.APPS_SCRIPT_URL;
  if (url) {
    try {
      const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'action=dados', { redirect: 'follow' });
      const j = await r.json();
      if (j && j.ok) return { config: j.config, cultos: j.cultos || [] };
    } catch (e) { /* cai para o CSV */ }
  }
  let cultos = [];
  try { cultos = cultosDoCSV(await (await fetch(CSV_CULTOS)).text()); } catch (e) {}
  return { config: { ensaioPadrao: ENSAIO_PADRAO, culto: CULTO_PADRAO, overrides: {} }, cultos };
}

// ── datas ──
function hojeNoFuso() {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [y, m, d] = p.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
const ymdUTC = d => d.toISOString().slice(0, 10);
const somaMin = (hhmm, min) => {
  const [h, m] = hhmm.split(':').map(Number);
  const t = h * 60 + m + min;
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
};
const dtLocal = (ymd, hhmm) => ymd.replace(/-/g, '') + 'T' + hhmm.replace(':', '') + '00';
const dtStampUTC = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const hhmm = h => { const m = /^(\d{1,2}):(\d{2})/.exec(h || ''); return m ? m[1].padStart(2, '0') + ':' + m[2] : null; };

// ── ICS ──
const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function dobra(linha) {
  const out = []; let resto = Array.from(linha);
  let atual = '', bytes = 0;
  for (const ch of resto) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > 73) { out.push(atual); atual = ' ' + ch; bytes = 1 + b; }
    else { atual += ch; bytes += b; }
  }
  out.push(atual);
  return out.join('\r\n');
}

const VTIMEZONE = [
  'BEGIN:VTIMEZONE', 'TZID:' + FUSO,
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'TZNAME:EDT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'TZNAME:EST', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
  'END:VTIMEZONE'
];

function evento({ uid, ini, fim, titulo, descricao, stamp }) {
  const l = ['BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + stamp,
    'DTSTART;TZID=' + FUSO + ':' + ini, 'DTEND;TZID=' + FUSO + ':' + fim,
    'SUMMARY:' + esc(titulo)];
  if (descricao) l.push('DESCRIPTION:' + esc(descricao));
  l.push('END:VEVENT');
  return l;
}

function montarICS({ config, cultos }) {
  const stamp = dtStampUTC();
  const cfgEnsaio = hhmm(config && config.ensaioPadrao) || ENSAIO_PADRAO;
  const cfgCulto = hhmm(config && config.culto) || CULTO_PADRAO;
  const over = (config && config.overrides) || {};
  const porData = {}; cultos.forEach(c => { porData[c.data] = c; });

  const hoje = hojeNoFuso();
  const dom = new Date(hoje); dom.setUTCDate(dom.getUTCDate() - dom.getUTCDay() - 7 * SEMANAS_ATRAS);

  const linhas = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Banda Rive-Sud//Agenda//PT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Banda Rive-Sud', 'X-WR-TIMEZONE:' + FUSO, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  linhas.push(...VTIMEZONE);

  for (let i = 0; i <= SEMANAS_ATRAS + SEMANAS_A_FRENTE; i++) {
    const k = ymdUTC(dom);
    const ensaio = hhmm(over[k]) || cfgEnsaio;
    let fimEnsaio = cfgCulto;
    if (fimEnsaio <= ensaio) fimEnsaio = somaMin(ensaio, 60);
    const c = porData[k];

    linhas.push(...evento({ uid: 'ensaio-' + k + '@banda-rivesud', ini: dtLocal(k, ensaio), fim: dtLocal(k, fimEnsaio), titulo: 'Ensaio Rive-Sud', stamp }));

    let desc = '';
    if (c && c.musicas.length) {
      desc = 'Repertório\n' + c.musicas.map((m, n) => (n + 1) + '. ' + m.nome + (m.tom ? ' (' + m.tom + ')' : '')).join('\n');
      if (c.ministro) desc += '\n\nMinistro(a): ' + c.ministro;
    } else desc = 'Repertório a definir.';
    desc += '\n\nhttps://banda-rivesud.netlify.app';
    linhas.push(...evento({ uid: 'culto-' + k + '@banda-rivesud', ini: dtLocal(k, cfgCulto), fim: dtLocal(k, somaMin(cfgCulto, CULTO_DURACAO_MIN)), titulo: 'Culto Rive-Sud', descricao: desc, stamp }));

    dom.setUTCDate(dom.getUTCDate() + 7);
  }
  const minData = ymdUTC(new Date(hoje.getTime() - 28 * 86400000));
  ((config && config.extras) || []).forEach(x => {
    const h = hhmm(x.hora);
    if (!h || !/^\d{4}-\d{2}-\d{2}$/.test(x.data || '') || x.data < minData) return;
    linhas.push(...evento({ uid: 'extra-' + x.data + '-' + h.replace(':', '') + '@banda-rivesud', ini: dtLocal(x.data, h), fim: dtLocal(x.data, somaMin(h, 90)), titulo: 'Ensaio extra Rive-Sud', descricao: x.obs || '', stamp }));
  });
  linhas.push('END:VCALENDAR');
  return linhas.map(dobra).join('\r\n') + '\r\n';
}

exports.handler = async () => {
  try {
    const dados = await carregarDados();
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Content-Disposition': 'inline; filename="banda-rivesud.ics"' },
      body: montarICS(dados)
    };
  } catch (e) {
    return { statusCode: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: 'Erro ao gerar o calendário: ' + e.message };
  }
};

exports._test = { montarICS, parseCSV, cultosDoCSV };
