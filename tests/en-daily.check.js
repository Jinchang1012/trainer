/* 英文模組「今日練習清單」檢查（不需安裝任何套件）：
 *   node tests/en-daily.check.js
 * 直接從 modules/en/index.html 取出 STORENORM／MERGESTORE／DAILY 區塊與 dayOf()、today() 來跑，測的就是上線的那份程式。
 * 檢查：daylog 合併（冪等、兩個方向相同、不改動 incoming、舊紀錄沒有 daylog）、只留今天與昨天（含過午夜匯出昨天）、
 * 單字分區優先序（答錯 > 新學 > 複習）、先錯後對算答錯、Part 5 依考點分組、題目已刪除就略過、兩台裝置同一天聯集、過期紀錄回傳 null。
 * 「現在時間」由假的 Date 控制；日期一律用本機時區建立，與執行環境的時區無關。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'modules', 'en', 'index.html'), 'utf8');
const block = name => {
  const m = html.match(new RegExp('\\/\\* === '+name+'_BEGIN ===[\\s\\S]*?\\/\\* === '+name+'_END === \\*\\/'));
  assert(m, '找不到 '+name+' 區塊');
  return m[0];
};
const line = name => {
  const m = html.match(new RegExp('^function '+name+'\\(.*$', 'm'));
  assert(m, '找不到 '+name+'()');
  return m[0];
};

const RealDate = Date;
let NOW = 0;
class FakeDate extends RealDate {
  constructor(...a){ if(a.length) super(...a); else super(NOW); }
  static now(){ return NOW; }
}
const at = (d, h, mi) => new RealDate(2026, 11, d, h, mi||0).getTime();   // 2026-12-<d> 本機時間

/* 測試用的題庫與查詢函式（取代頁面上的全域資料） */
const VOCAB = {
  'office-1': {id:'office-1', word:'streamline', pos:'v.', meaning:'（流程）使精簡、簡化', example:'The new software will **streamline** the approval process.'},
  'w-occur':  {id:'w-occur', word:'occur', pos:'v.', meaning:'發生', example:'Delays **occur** often.'},
  'w-verify': {id:'w-verify', word:'verify', pos:'v.', meaning:'核實', example:'Please **verify** the figures.'},
  'w-launch': {id:'w-launch', word:'launch', pos:'v.', meaning:'推出', example:'They will **launch** the product next week.'},
};
const QUESTIONS = {
  'q-1': {id:'q-1', category:'pos', question:'All shipments ___ from the Taoyuan warehouse must be inspected.', options:['depart','departing','departed','departure'], answer:1},
  'q-2': {id:'q-2', category:'prep', question:'The meeting starts ___ 9 a.m.', options:['at','on','in','by'], answer:0},
  'q-3': {id:'q-3', category:'pos', question:'She spoke ___ about the plan.', options:['confident','confidently','confidence','confide'], answer:1},
};
const CATS = {pos:'詞性', prep:'介係詞'};
const ctx = {
  Date: FakeDate,
  store: null,
  vById: id => VOCAB[id] || null,
  qById: id => QUESTIONS[id],
  catName: k => CATS[k] || k,
  sentItems: () => ({sentences:[{id:'sent-1', zh:'新軟體將使流程更精簡。', answers:['The new software will streamline the process.']}],
                     questions:[{id:'qs-1', zh:'你們有留工時紀錄嗎？', q:'Do you keep time records?'}]}),
  fmFamilies: () => [{id:'family-1', forms:[{word:'apply', pos:'v.', meaning:'申請；應徵'}, {word:'applicant', pos:'n.', meaning:'申請人'}]}],
  fmSynsets: () => [{id:'synset-1', frames:[{tpl:'Could you ___ that the invoice total is correct?', best:'verify'}]}],
  rsetById: id => id==='r-1' ? {id:'r-1', title:'師徒培訓計畫公告', questions:[{}, {}]} : undefined,
  ebItems: () => ctx.store.errbank.items,
};
vm.createContext(ctx);
vm.runInContext([line('dayOf'), line('today'), block('STORENORM'), block('MERGESTORE'), block('DAILY'),
  ';this.api={defaults,normSentFields,mergeStore,dlPrune,dailyReport};'].join('\n'), ctx);
const { defaults, normSentFields, mergeStore, dlPrune, dailyReport } = ctx.api;

const clone = x => JSON.parse(JSON.stringify(x));
let checks = 0;
function eq(a, b, msg){ checks++; assert.deepStrictEqual(clone(a), clone(b), msg); }
function ok(v, msg){ checks++; assert(v, msg); }
const ev = (t, k, okv, nw) => nw ? {t, k, ok:okv, nw:1} : {t, k, ok:okv};
function storeWith(log, extra){
  const s = Object.assign(defaults(), extra||{});
  s.daylog = log;
  return normSentFields(s);
}

/* ── 完整清單：分區、優先序、先錯後對、分組、刪除略過、昨天的紀錄不混進來 ── */
NOW = at(17, 21);
ctx.store = storeWith([
  ev(at(16, 22), 'v:w-verify', 0),                // 昨天答錯，不影響今天
  ev(at(17, 9, 0), 'v:office-1', 0),
  ev(at(17, 9, 1), 'v:w-launch', 0, true),        // 今天新學又答錯 → 歸「答錯或忘記」並註明今天新學
  ev(at(17, 9, 2), 'v:w-occur', 1, true),
  ev(at(17, 9, 3), 'v:office-1', 1),              // 先錯後對仍算答錯
  ev(at(17, 9, 4), 'v:w-verify', 1),
  ev(at(17, 9, 5), 'v:gone-1', 0),                // 單字已刪除
  ev(at(17, 10, 0), 'q:q-1', 0),
  ev(at(17, 10, 1), 'q:q-2', 1),
  ev(at(17, 10, 2), 'q:q-3', 1),
  ev(at(17, 10, 3), 'q:q-gone', 0),               // 題目已刪除
  ev(at(17, 11, 0), 's:sent-1', 0),
  ev(at(17, 11, 1), 'f:family-1/apply', 0),
  ev(at(17, 11, 2), 'f:synset-1#0', 0),
  ev(at(17, 11, 3), 'f:synset-1#9', 0),           // frame 已不存在
  ev(at(17, 12, 0), 'r:r-1#0', 0),
  ev(at(17, 12, 1), 'r:r-1#1', 1),
  ev(at(17, 13, 0), 'e:eb-1', 0),
  ev(at(17, 13, 1), 'z:whatever', 0),             // 未知種類（較新版本寫的）
], {
  vsrs: {'office-1':{box:1, seen:5, lapses:2}, 'w-occur':{box:2, seen:1}, 'w-verify':{box:3, seen:4}, 'w-launch':{box:0, seen:1}},
  errbank: {items:[{id:'eb-1', wrong:'He go to work.', right:'He goes to work.', tag:'單複數'}], del:{}},
});
const R = dailyReport();
eq(R.text, [
  '【英文練習 2026-12-17（四）】',
  '作答 14 次，答對 6 次。',
  '請用英文跟我對話，讓我有機會用到下面的內容。先考「答錯或忘記」的，我用錯時請糾正並用中文簡短說明。',
  '',
  '■ 答錯或忘記（2）',
  '- streamline (v.) （流程）使精簡、簡化｜生疏，忘過 2 次',
  '  例：The new software will streamline the approval process.',
  '- launch (v.) 推出｜生疏，今天新學',
  '  例：They will launch the product next week.',
  '■ 今天新學（1）',
  '- occur (v.) 發生｜學習中',
  '  例：Delays occur often.',
  '■ 複習答對（1）',
  '- verify (v.) 核實｜熟練',
  '■ 文法 Part 5：3 題，錯 1 題',
  '  詞性 2 題錯 1 題、介係詞 1 題全對',
  '- [詞性] All shipments ___ from the Taoyuan warehouse must be inspected. → departing',
  '■ 組句：1 題，錯 1 題',
  '- 新軟體將使流程更精簡。 → The new software will streamline the process.',
  '■ 詞族：2 題，錯 2 題',
  '- apply (v.) 申請；應徵',
  '- Could you ___ that the invoice total is correct? → verify',
  '■ 閱讀 Part 6・7：2 題，錯 1 題',
  '- 《師徒培訓計畫公告》第 1 小題',
  '■ 錯句本：1 題，錯 1 題',
  '- He go to work. → He goes to work.（單複數）',
].join('\n'), '完整清單文字');
eq({day:R.day, isToday:R.isToday, words:R.words, others:R.others}, {day:R.day, isToday:true, words:4, others:9}, '計數與是否今天');

/* 還沒排入複習（沒有 vsrs）與很熟 */
ctx.store = storeWith([ev(at(17, 8), 'v:w-occur', 1), ev(at(17, 8, 1), 'v:w-verify', 1)], {vsrs:{'w-verify':{box:6, seen:9}}});
eq(dailyReport().text.split('\n').slice(4), ['■ 複習答對（2）', '- occur (v.) 發生｜還沒排入複習', '- verify (v.) 核實｜很熟'], '熟悉程度對照');

/* ── 過期與日界 ── */
ctx.store = storeWith([]);
eq(dailyReport(), null, '沒有紀錄 → null');
ctx.store = storeWith([ev(at(17, 9), 'v:w-verify', 1)]);
NOW = at(20, 9);
eq(dailyReport(), null, '三天沒練、log 還沒被清 → null');
ctx.store = storeWith([ev(at(17, 9), 'v:gone-1', 1)]);
NOW = at(17, 21);
eq(dailyReport(), null, '只剩已刪除的題目 → null');

NOW = at(18, 0, 10);   // 過午夜：前天的清掉、昨天的還在
const S = storeWith([ev(at(16, 23, 59), 'v:office-1', 0), ev(at(17, 0, 0), 'v:w-occur', 1), ev(at(17, 23, 50), 'v:w-verify', 1)]);
ctx.store = S;
const Y = dailyReport();
eq([Y.isToday, Y.words, Y.text.split('\n')[0]], [false, 2, '【英文練習 2026-12-17（四）】'], '午夜後匯出的是昨天');
dlPrune(S);
eq(S.daylog.map(x=>x.k), ['v:w-occur', 'v:w-verify'], '寫入時只留今天和昨天');
S.daylog.push(ev(at(18, 0, 5), 'q:q-1', 0));
eq([dailyReport().isToday, dailyReport().others, dailyReport().words], [true, 1, 0], '今天一有紀錄就改匯出今天');

/* ── 合併 ── */
NOW = at(17, 21);
function mergedLog(a, b){ const L = clone(a); mergeStore(L, clone(b)); return L.daylog; }
const A = storeWith([ev(at(17, 9), 'v:w-verify', 1), ev(at(17, 10), 'q:q-1', 0), ev(at(17, 10), 'q:q-2', 1)]);
const B = storeWith([ev(at(17, 10), 'q:q-1', 0), ev(at(17, 10), 'q:q-3', 1), ev(at(17, 11), 'v:w-verify', 0)]);
B.daylog.push(ev(at(14, 9), 'v:office-1', 0), {t:'x', k:1}, null);   // normSentFields 之後才混進來的過期與壞資料
const B0 = clone(B);
const AB = clone(A); mergeStore(AB, B);
eq(B, B0, 'incoming 不可被改動');
const want = [ev(at(17, 9), 'v:w-verify', 1), ev(at(17, 10), 'q:q-1', 0), ev(at(17, 10), 'q:q-2', 1), ev(at(17, 10), 'q:q-3', 1), ev(at(17, 11), 'v:w-verify', 0)];
eq(AB.daylog, want, '聯集、依時間排序、過期與壞資料不收');
eq(mergedLog(B, A), want, 'B←A 與 A←B 結果相同');
const AB2 = clone(AB); mergeStore(AB2, B);
eq(AB2.daylog, AB.daylog, '同一份併入第二次不變');
const AA = clone(A); mergeStore(AA, clone(A));
eq(AA.daylog, A.daylog, '自己併自己不變');

/* 舊存檔／舊雲端紀錄沒有 daylog */
const oldInc = clone(A); delete oldInc.daylog;
eq(mergedLog(A, oldInc), A.daylog, 'incoming 沒有 daylog');
const oldLoc = clone(A); delete oldLoc.daylog;
eq(mergedLog(oldLoc, A), A.daylog, '本機舊存檔沒有 daylog');
eq(normSentFields({daylog:'壞掉'}).daylog, [], 'daylog 不是陣列 → []');
eq(defaults().daylog, [], 'defaults 有 daylog');

/* 兩台裝置同一天：合併後的清單是兩邊的聯集 */
ctx.store = AB;
const U = dailyReport();
eq([U.words, U.others], [1, 3], '兩台裝置的題目都在（verify＋三題 Part 5）');
ok(U.text.indexOf('■ 答錯或忘記（1）\n- verify (v.) 核實｜還沒排入複習') >= 0, '一台答對、另一台答錯 → 算答錯');
ok(U.text.indexOf('作答 5 次，答對 3 次。') >= 0, '作答次數來自合併後的 log');

console.log('en-daily：通過 '+checks+' 項檢查');
