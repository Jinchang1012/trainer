/* 英文模組「今日練習 Google 文件」檢查（不需安裝任何套件）：
 *   node tests/en-gddoc.check.js
 * 直接從 modules/en/index.html 取出 GDDOC 區塊與 gdPush() 來跑，測的就是上線的那份程式；Drive API 與 dailyReport() 用假的。
 * 檢查：第一次建立文件（檔名、類型、內容）、之後 PATCH 同一份、清單沒變不寫、同時觸發只建一份、
 * 用檔名找回既有文件、文件被刪（404）就重建、403 停手到換 token、其他錯誤下次重試、沒有清單不送請求、
 * 途中換帳號不寫；gdPush 成功的前景 push 才觸發、keepalive 與失敗的 push 不觸發、文件失敗不影響 push 狀態。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'modules', 'en', 'index.html'), 'utf8');
const gddoc = html.match(/\/\* === GDDOC_BEGIN ===[\s\S]*?\/\* === GDDOC_END === \*\//);
assert(gddoc, '找不到 GDDOC 區塊');
const gdPushSrc = html.match(/^async function gdPush\([\s\S]*?\n\}\n/m);
assert(gdPushSrc, '找不到 gdPush()');

const RealDate = Date;
const NOW = new RealDate(2026, 11, 17, 21, 5).getTime();   // 本機時間 2026-12-17 21:05
class FakeDate extends RealDate {
  constructor(...a){ if(a.length) super(...a); else super(NOW); }
  static now(){ return NOW; }
}
const STAMP = '更新時間：2026-12-17 21:05（裝置時間）';
const DOC_NAME = '英文每日練習（語言學習 app 自動更新）';
const DOC_MIME = 'application/vnd.google-apps.document';

/* 假 Drive：記下每個請求，依 handler 回應 */
let calls = [], reply = null, warns = [], report = null, nextId = 0;
const resp = (status, body) => ({status, ok: status>=200 && status<300, json: async()=>body});
function drive(url, opts){
  opts = opts || {};
  const c = {url, method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body};
  calls.push(c);
  if(reply){ const r = reply(c); if(r) return r; }
  if(c.method==='GET') return resp(200, {files: []});
  if(c.method==='POST') return resp(200, {id: 'doc-'+(++nextId)});
  return resp(200, {});
}
const ctx = {
  Date: FakeDate,
  console: {warn: (...a)=>warns.push(a.join(' ')), log: console.log},
  GD: null,
  storeOwner: 'me@example.com',
  dailyReport: () => report,
  gdApiFetch: async (url, opts) => drive(url, opts),
};
vm.createContext(ctx);
vm.runInContext(gddoc[0]+'\n'+gdPushSrc[0]+'\n;this.api={gdDocSync,gdDocNoteToken,gdPush};', ctx);
const { gdDocSync, gdDocNoteToken } = ctx.api;

let checks = 0;
function eq(a, b, msg){ checks++; assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), msg); }
function ok(v, msg){ checks++; assert(v, msg); }
const freshGD = () => ({docId: null, docText: null, docBlocked: false});
const R = text => ({text, day: 0, isToday: true, words: 1, others: 0});
const kinds = () => calls.map(c => c.method+' '+(c.url.indexOf('/upload/')>=0 ? 'upload' : 'meta'));
async function sync(){ calls = []; await gdDocSync('me@example.com'); }
function parseMultipart(c){
  const b = /boundary=(.+)$/.exec(c.headers['Content-Type'])[1];
  const parts = c.body.split('--'+b).slice(1, -1).map(p => {
    const i = p.indexOf('\r\n\r\n');
    return {head: p.slice(2, i), body: p.slice(i+4, -2)};
  });
  ok(c.body.endsWith('--'+b+'--'), 'multipart 結尾');
  return parts;
}

(async () => {
  /* ── 第一次：找不到 → 建立 Google 文件 ── */
  ctx.GD = freshGD(); report = R('【英文練習 A】\n- streamline'); reply = null;
  await sync();
  eq(kinds(), ['GET meta', 'POST upload'], '第一次：先找、再建立');
  const find = new URL(calls[0].url);
  eq([find.searchParams.get('q'), find.searchParams.get('spaces'), find.searchParams.get('orderBy'), find.searchParams.get('fields')],
     ["name='"+DOC_NAME+"' and mimeType='"+DOC_MIME+"' and trashed=false", 'drive', 'createdTime', 'files(id)'], '用檔名與類型找、排除垃圾桶、取最早建立的');
  const create = calls[1], cu = new URL(create.url);
  eq([cu.pathname, cu.searchParams.get('uploadType')], ['/upload/drive/v3/files', 'multipart'], '建立走 multipart 上傳');
  const parts = parseMultipart(create);
  eq(parts.length, 2, 'multipart 兩段');
  eq(JSON.parse(parts[0].body), {name: DOC_NAME, mimeType: DOC_MIME}, '建立的是 Drive 根目錄的 Google 文件（沒指定 parents）');
  ok(/^Content-Type: text\/plain; charset=UTF-8$/i.test(parts[1].head), '內容以 UTF-8 純文字上傳');
  eq(parts[1].body, STAMP+'\n\n【英文練習 A】\n- streamline', '內容：更新時間、空行、清單');
  eq(ctx.GD.docId, 'doc-1', '記住文件 id');

  /* ── 清單變了：PATCH 同一份，整份取代 ── */
  report = R('【英文練習 A】\n- streamline\n- occur');
  await sync();
  eq(kinds(), ['PATCH upload'], '第二次只 PATCH，不再找也不再建');
  const up = new URL(calls[0].url);
  eq([up.pathname, up.searchParams.get('uploadType')], ['/upload/drive/v3/files/doc-1', 'media'], 'PATCH 同一份文件');
  eq(calls[0].headers['Content-Type'], 'text/plain; charset=UTF-8', 'PATCH 內容類型');
  eq(calls[0].body, STAMP+'\n\n【英文練習 A】\n- streamline\n- occur', 'PATCH 內容');

  /* ── 清單沒變：不寫（冪等） ── */
  await sync();
  eq(calls.length, 0, '同一份清單第二次不送請求');
  report = R('【英文練習 A】\n- streamline\n- occur');   // 新物件、同樣文字
  await sync();
  eq(calls.length, 0, '文字相同就不寫');

  /* ── 同時觸發兩次：排隊，只建一份 ── */
  ctx.GD = freshGD(); report = R('【英文練習 B】'); calls = [];
  await Promise.all([gdDocSync('me@example.com'), gdDocSync('me@example.com')]);
  eq(kinds(), ['GET meta', 'POST upload'], '連續觸發兩次只建立一份文件');

  /* ── 新頁面：用檔名找回既有文件，PATCH 它 ── */
  ctx.GD = freshGD(); report = R('【英文練習 C】');
  reply = c => c.method==='GET' ? resp(200, {files: [{id: 'old-1'}, {id: 'old-2'}]}) : null;
  await sync();
  eq(kinds(), ['GET meta', 'PATCH upload'], '找到既有文件就更新它');
  ok(calls[1].url.indexOf('/files/old-1?')>=0, '更新最早建立的那份');
  eq(ctx.GD.docId, 'old-1', '記住找到的 id');

  /* ── 文件被刪（404）：重建 ── */
  report = R('【英文練習 C】\n- verify');
  reply = c => c.method==='PATCH' ? resp(404, {}) : null;
  await sync();
  eq(kinds(), ['PATCH upload', 'POST upload'], '404 → 直接建立新文件');
  eq(ctx.GD.docId, 'doc-'+nextId, '改記新文件的 id');
  eq(parseMultipart(calls[1])[1].body, STAMP+'\n\n【英文練習 C】\n- verify', '重建的內容');

  /* ── 403：不拋錯、停手、警告一次；同一個 token 不恢復，換 token 才恢復 ── */
  ctx.GD = freshGD(); report = R('【英文練習 D】'); warns = [];
  gdDocNoteToken('tok-old');
  reply = () => resp(403, {});
  await sync();
  eq(kinds(), ['GET meta'], '403 的那次只送出一個請求');
  ok(ctx.GD.docBlocked, '403 → 本頁停手');
  report = R('【英文練習 D】\n- launch');
  await sync();
  eq(calls.length, 0, '停手期間不送請求');
  gdDocNoteToken('tok-old');
  await sync();
  eq(calls.length, 0, '同一個 token 不恢復');
  eq(warns.length, 1, '只警告一次');
  gdDocNoteToken('tok-new'); reply = null;
  await sync();
  eq(kinds(), ['GET meta', 'POST upload'], '拿到新 token 就恢復寫入');
  reply = () => resp(403, {});
  report = R('【英文練習 D】\n- launch\n- occur');
  await sync();
  eq(warns.length, 1, '之後再遇到 403 也不重複警告');
  gdDocNoteToken('tok-newer'); reply = null;

  /* ── 其他錯誤：不拋錯、不停手、下次重試 ── */
  ctx.GD = freshGD(); report = R('【英文練習 E】');
  reply = c => c.method==='POST' ? resp(500, {}) : null;
  await sync();
  ok(!ctx.GD.docBlocked && ctx.GD.docId===null && ctx.GD.docText===null, '500 → 不停手、沒有記住任何東西');
  reply = () => { throw new Error('network down'); };
  await sync();
  ok(!ctx.GD.docBlocked, '網路錯誤 → 不停手');
  reply = null;
  await sync();
  eq(kinds(), ['GET meta', 'POST upload'], '恢復後同一份清單會重送');

  /* ── 沒有清單：不送請求 ── */
  ctx.GD = freshGD(); report = null;
  await sync();
  eq(calls.length, 0, '沒有清單不送請求');

  /* ── 帳號守衛 ── */
  report = R('【英文練習 F】');
  calls = []; await gdDocSync('other@example.com');
  eq(calls.length, 0, '觸發時的帳號已不是目前帳號 → 不寫');
  reply = c => { if(c.method==='GET'){ ctx.storeOwner = 'other@example.com'; } return null; };
  await sync();
  eq(kinds(), ['GET meta'], '找文件途中換了帳號 → 不寫');
  ok(ctx.GD.docId===null, '途中換帳號不記 id');
  ctx.storeOwner = 'me@example.com'; reply = null;

  /* ── gdPush 觸發點 ── */
  const st = [];
  let appdataFail = false;
  Object.assign(ctx, {
    navigator: {onLine: true},
    store: {},
    normEmail: e => e,
    gdHasIdentity: () => true,
    gdStoreIsMeaningful: () => true,
    gdSetStatus: s => st.push(s),
    gdGetToken: async () => ({ok: true, accessToken: 'tok-newer'}),
    gdFindFile: async () => 'app-1',
    gdMakeBody: () => ({}),
    gdUpdate: async () => { if(appdataFail) throw new Error('update failed 500'); return true; },
    gdCreate: async () => ({}),
  });
  const pushGD = () => Object.assign(freshGD(), {pulledOnce: true, cloudHadData: true, email: 'me@example.com', fileId: 'app-1'});
  const settle = () => new Promise(r => setTimeout(r, 0));

  ctx.GD = pushGD(); report = R('【英文練習 G】'); calls = [];
  await ctx.api.gdPush(false); await settle(); await gdDocSync('nobody');
  eq(kinds(), ['GET meta', 'POST upload'], '前景 push 成功 → 寫文件');
  eq(st[st.length-1], 'ok', 'push 狀態 ok');

  ctx.GD = pushGD(); report = R('【英文練習 H】'); calls = [];
  await ctx.api.gdPush(true); await settle(); await gdDocSync('nobody');
  eq(calls.length, 0, 'keepalive push 不寫文件');

  appdataFail = true; ctx.GD = pushGD(); calls = [];
  await ctx.api.gdPush(false); await settle(); await gdDocSync('nobody');
  eq(calls.length, 0, 'push 失敗不寫文件');
  eq(st[st.length-1], 'fail', 'push 失敗狀態');
  appdataFail = false;

  ctx.GD = pushGD(); calls = []; st.length = 0;
  reply = () => resp(500, {});
  await ctx.api.gdPush(false); await settle(); await gdDocSync('nobody');
  eq(kinds(), ['GET meta'], '文件請求確實送出');
  eq([st, ctx.GD.banner], [['syncing', 'ok'], undefined], '文件寫入失敗不影響 push 狀態與橫幅');
  reply = null;

  console.log('en-gddoc：通過 '+checks+' 項檢查');
})().catch(e => { console.error(e); process.exit(1); });
