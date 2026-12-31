'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
// Pure renderer presentation only: no data-home, native readers or account data.
const view = require('../src/chat-view.js');
const dictionary = require('../src/i18n-chat.js');
const english = value => dictionary[value] || value;

for (const folder of ['src', 'macos/src']) {
  test(folder + ': maintenance distinguishes unknown execution from invalid output and hides IPC wrappers', () => {
    const presentation = require('../' + folder + '/chat-view.js');
    const messages = { ...require('../' + folder + '/i18n-chat.js'), ...require('../' + folder + '/i18n-chat-manager.js') };
    const translate = value => messages[value] || value;
    const wrapped = new Error("Error invoking remote method 'chat-maintenance': Error: CHAT_EXECUTION_UNKNOWN");
    const unknown = presentation.maintenancePresentation({ state: 'failed', reason: wrapped.message });
    assert.equal(unknown.state, 'unknown');
    assert.equal(unknown.resumeLabel, '核对并继续整理');
    assert.match(unknown.detail, /执行结果尚未确认.*原聊天和已完成阶段已保留/);
    assert.equal(presentation.maintenanceErrorText(wrapped), unknown.detail);
    assert.equal(presentation.maintenancePresentation({state:'failed',reason:'CHAT_GENERATION_SERIAL_ONLY'}).state,'unknown');
    assert.doesNotMatch(presentation.maintenanceErrorText({code:'CHAT_GENERATION_SERIAL_ONLY'},translate),/CHAT_|[\u3400-\u9fff]/);
    assert.doesNotMatch(presentation.maintenanceErrorText(wrapped, translate), /CHAT_|remote method|[\u3400-\u9fff]/);
    const invalid = presentation.maintenanceErrorText({ code: 'CHAT_GENERATION_OUTPUT' });
    const oversized = presentation.maintenanceErrorText(new Error("Error invoking remote method 'chat-maintenance': Error: CHAT_GENERATION_OUTPUT_BUDGET"));
    assert.match(invalid, /格式未通过校验/); assert.match(oversized, /超过容量限制/);
    assert.doesNotMatch(invalid + oversized, /执行结果尚未确认/);
    const arbitrary = presentation.maintenanceErrorText(new Error('SYNTHETIC_PRIVATE_REMOTE_BODY'));
    assert.doesNotMatch(arbitrary, /SYNTHETIC_PRIVATE_REMOTE_BODY/);
    assert.match(arbitrary, /原聊天和已完成阶段已保留/);
    assert.equal(presentation.maintenancePresentation({ state: 'running' }).detail, '');
    assert.equal(presentation.maintenancePresentation({ state: 'running', reason: 'CHAT_EXECUTION_UNKNOWN' }).state, 'running');
    assert.equal(presentation.maintenancePresentation({ state: 'running', reason: 'CHAT_EXECUTION_UNKNOWN' }).detail, '');
  });
  test(folder + ': legacy restart is available only with a bound server recovery flag and explains duplicate quota use', () => {
    const presentation = require('../' + folder + '/chat-view.js'),messages={...require('../'+folder+'/i18n-chat.js'),...require('../'+folder+'/i18n-chat-manager.js')},translate=value=>messages[value]||value;
    const value={state:'failed',reason:'CHAT_GENERATION_SERIAL_ONLY',recovery:{canRetry:true,taskId:'synthetic-old-task',reason:'legacy-execution-unlocatable',retainedCalls:1}},display=presentation.maintenancePresentation(value);
    assert.equal(display.canRetry,true);assert.equal(display.retryTaskId,'synthetic-old-task');assert.match(display.detail,/旧任务记录会保留.*重复计入额度/);assert.match(display.retryConfirmation,/无法确认.*重复计入额度.*原聊天、归档和旧任务记录.*不会重发/);
    const translated=presentation.maintenancePresentation(value,translate);assert.doesNotMatch(translated.retryConfirmation+translated.detail,/[\u3400-\u9fff]/);assert.match(translated.retryConfirmation,/quota again.*will be preserved.*will not be resent/);
    const followup=presentation.maintenancePresentation({...value,recovery:{...value.recovery,reason:'maintenance-retry-unconfirmed'}},translate);
    assert.equal(followup.canRetry,true);assert.match(followup.detail,/previous maintenance retry/);assert.doesNotMatch(followup.detail+followup.retryConfirmation,/[\u3400-\u9fff]/);
    for(const invalid of [{...value,recovery:undefined},{...value,state:'running'},{...value,recovery:{...value.recovery,canRetry:false}},{...value,recovery:{...value.recovery,taskId:'../not-a-task'}},{...value,recovery:{...value.recovery,reason:'not-verified'}}]){const blocked=presentation.maintenancePresentation(invalid);assert.equal(blocked.canRetry,false);assert.equal(blocked.retryTaskId,null);assert.equal(blocked.retryConfirmation,'');}
  });
  test(folder + ': confirmed maintenance timeout, interruption and quota failures have distinct safe explanations', () => {
    const presentation=require('../'+folder+'/chat-view.js'),messages={...require('../'+folder+'/i18n-chat.js'),...require('../'+folder+'/i18n-chat-manager.js')},translate=value=>messages[value]||value;
    for(const [code,expected]of [['CHAT_GENERATION_TIMEOUT',/已超时/],['GENERATION_TIMEOUT',/已超时/],['CHAT_MAINTENANCE_TIME_EXHAUSTED',/达到时间预算，整理已停止/],['CHAT_GENERATION_INTERRUPTED',/已确认中断/],['CHAT_MAINTENANCE_STOPPED',/整理已停止/],['CHAT_QUOTA_EXHAUSTED',/额度不足/]]){
      const value={state:'failed',reason:code},display=presentation.maintenancePresentation(value);
      assert.equal(display.state,'failed');assert.match(display.detail,expected);assert.match(display.detail,/原聊天和已完成阶段已保留/);assert.doesNotMatch(display.detail,/格式未通过|执行结果尚未确认/);
      const wrapped=new Error("Error invoking remote method 'chat-maintenance': Error: "+code),english=presentation.maintenanceErrorText(wrapped,translate);assert.doesNotMatch(english,/CHAT_|remote method|[\u3400-\u9fff]/);assert.match(english,/preserved/);
    }
    const failed=presentation.maintenanceErrorText({code:'CHAT_GENERATION_FAILED'});assert.doesNotMatch(failed,/已确认中断|超时|额度不足|格式未通过|执行结果尚未确认/);
  });
  test(folder + ': local evidence failure only promises saved batch reuse when both retained-result flags are confirmed', () => {
    const presentation=require('../'+folder+'/chat-view.js'),messages={...require('../'+folder+'/i18n-chat.js'),...require('../'+folder+'/i18n-chat-manager.js')},translate=value=>messages[value]||value;
    const reason='MEMORY_EVIDENCE',value={state:'failed',reason},retained={...value,memoryProgress:{resultRetained:true,localValidation:'evidence-failed'}};
    const generic=presentation.maintenancePresentation(value);assert.equal(generic.state,'failed');assert.match(generic.detail,/本地记忆证据校验未通过.*整理尚未完成/);assert.doesNotMatch(generic.detail,/已生成并保存|复用本批|执行结果尚未确认|格式未通过|超时/);
    const saved=presentation.maintenancePresentation(retained);assert.match(saved.detail,/本批结果已生成并保存.*本地记忆证据校验未通过.*换聊尚未完成/);assert.match(saved.detail,/复用本批结果.*后续批次仍可能正常生成/);assert.equal(saved.canRetry,false);
    const wrapped=new Error("Error invoking remote method 'chat-maintenance': Error: MEMORY_EVIDENCE PRIVATE_DETAIL");assert.equal(presentation.maintenanceErrorText(wrapped,undefined,retained),saved.detail);const english=presentation.maintenanceErrorText(wrapped,translate,retained);assert.match(english,/generated and saved.*validation did not pass.*handoff is incomplete.*reuse this batch.*later batches/);assert.doesNotMatch(english,/MEMORY_|PRIVATE_DETAIL|remote method|[\u3400-\u9fff]/);
    for(const memoryProgress of [undefined,{resultRetained:true},{localValidation:'evidence-failed'},{resultRetained:'true',localValidation:'evidence-failed'},{resultRetained:true,localValidation:'not-confirmed'}])assert.doesNotMatch(presentation.maintenancePresentation({...value,memoryProgress}).detail,/已生成并保存|复用本批/);
    assert.doesNotMatch(presentation.maintenancePresentation({...retained,reason:'CHAT_GENERATION_FAILED'}).detail,/已生成并保存|复用本批/);
    assert.equal(presentation.maintenancePresentation({...retained,recovery:{canRetry:true,reason:'legacy-execution-unlocatable',taskId:'synthetic-old'}}).canRetry,false);
  });
  test(folder + ': automatic completion is confirmed by the backend and never makes retained proposals a user task', () => {
    const presentation=require('../'+folder+'/chat-view.js'),messages={...require('../'+folder+'/i18n-chat.js'),...require('../'+folder+'/i18n-chat-manager.js')},translate=value=>messages[value]||value;
    assert.equal(presentation.maintenancePresentation({state:'completed',memoryReview:{automatic:true,pending:0,applied:3,skipped:2}}).detail,'记忆已自动更新。');
    assert.equal(presentation.maintenancePresentation({state:'completed',memoryReview:{automatic:true,pending:0}},translate).detail,'Memory was updated automatically.');
    for(const state of ['running','failed','completed']){
      const result=presentation.maintenancePresentation({state,memoryReview:{deferred:2,pending:2}});
      assert.doesNotMatch(result.detail,/复核|手工|已自动更新/);
    }
    assert.equal(presentation.maintenancePresentation({state:'running',memoryReview:{automatic:true,pending:0}}).detail,'');
    for(const pending of [undefined,1])assert.equal(presentation.maintenancePresentation({state:'completed',memoryReview:{automatic:true,pending}}).detail,'');
    const retained={memoryProgress:{resultRetained:true,localValidation:'evidence-failed'},memoryReview:{pending:2}};assert.match(presentation.maintenanceErrorText({code:'MEMORY_EVIDENCE'},undefined,retained),/复用本批结果/);assert.doesNotMatch(presentation.maintenanceErrorText({code:'MEMORY_EVIDENCE'},undefined,retained),/待复核/);
  });
  test(folder + ': a confirmed retained batch explains local commit conflict without blaming user edits or inviting another model request', () => {
    const presentation=require('../'+folder+'/chat-view.js'),messages={...require('../'+folder+'/i18n-chat.js'),...require('../'+folder+'/i18n-chat-manager.js')},translate=value=>messages[value]||value;
    const value={state:'failed',reason:'MEMORY_STALE',memoryProgress:{resultRetained:true,localValidation:'commit-failed'}},display=presentation.maintenancePresentation(value);
    assert.equal(display.state,'failed');assert.equal(display.canRetry,false);assert.match(display.detail,/本批结果已保存.*版本或来源顺序冲突.*原聊天和已完成批次保留.*修复后继续会复用本批结果/);assert.doesNotMatch(display.detail,/用户.*修改|执行结果尚未确认|重新生成|立即重试/);
    const wrapped=new Error("Error invoking remote method 'chat-maintenance': Error: MEMORY_STALE PRIVATE_REMOTE_BODY");assert.equal(presentation.maintenanceErrorText(wrapped,undefined,value),display.detail);const translated=presentation.maintenanceErrorText(wrapped,translate,value);assert.match(translated,/result is saved.*version or source-order conflict.*after the fix will reuse/);assert.doesNotMatch(translated,/MEMORY_STALE|PRIVATE_REMOTE_BODY|remote method|[\u3400-\u9fff]/);
    for(const memoryProgress of [undefined,{resultRetained:true},{localValidation:'commit-failed'},{resultRetained:'true',localValidation:'commit-failed'},{resultRetained:true,localValidation:'evidence-failed'}])assert.doesNotMatch(presentation.maintenancePresentation({...value,memoryProgress}).detail,/本批结果已保存|复用本批结果/);
  });
  test(folder + ': processing records report automatic outcomes without requiring a manual decision', () => {
    const presentation=require('../'+folder+'/chat-view.js'),messages={...require('../'+folder+'/i18n-chat.js'),...require('../'+folder+'/i18n-chat-manager.js')},translate=value=>messages[value]||value;
    const resolved=presentation.memoryReviewPresentation({module:'persona',reason:'stale-names',status:'resolved',resolution:'kept-current'},translate);
    assert.equal(resolved.status,'Processed automatically');assert.equal(resolved.reason,'Newer names were kept');assert.equal(resolved.disposition,'Current memory was kept');assert.equal(resolved.canDismiss,undefined);
    const pending=presentation.memoryReviewPresentation({module:'facts',reason:'MEMORY_STALE',status:'pending'},translate);assert.equal(pending.status,'Processing automatically');assert.doesNotMatch(JSON.stringify(pending),/review|confirm|manual/i);
    const unknown=presentation.memoryReviewPresentation({module:'facts',reason:'PRIVATE_UNTRUSTED_REASON',status:'resolved',resolution:'ignored'},translate);assert.doesNotMatch(JSON.stringify(unknown),/PRIVATE_UNTRUSTED_REASON|[\u3400-\u9fff]/);assert.equal(unknown.disposition,'Skipped automatically');
  });}

test('context and desktop registration recovery explain why sending is blocked without discarding the existing chat', () => {
  assert.match(view.readinessText({ initialized: true, ready: false, contextRecoveryRequired: true }), /原对话和输入已保留.*核对恢复.*明确选择/);
  assert.match(view.readinessText({ initialized: true, ready: false, desktopProject: { registrationRequired: true } }), /Codex 项目栏添加桌宠专用项目目录.*核对连接/);
});

test('an explicit reconciliation shows pending feedback in both chat surfaces and languages', () => {
  for (const folder of ['src','macos/src']) {
    const presentation=require('../'+folder+'/chat-view.js'),copy=require('../'+folder+'/i18n-chat.js');
    const pending={initialized:true,ready:false,reconciling:true,contextRecoveryRequired:true};
    assert.equal(presentation.readinessText(pending),'正在核对聊天状态与上下文容量…');
    assert.match(presentation.readinessText(pending,value=>copy[value]||value),/Checking chat state and context capacity/);
  }
});

test('native writer conflicts explain the recoverable desktop lock instead of exposing an RPC code', () => {
  assert.match(view.readinessText({ initialized: true, ready: false, connection: { state: 'error', reason: 'THREAD_WRITER_CONFLICT' } }), /当前聊天正被 Codex 客户端占用.*关闭该聊天/);
  assert.match(view.readinessText({ initialized: true, ready: false, connection: { state: 'error', reason: 'THREAD_NOT_LOADED' } }), /当前聊天尚未恢复.*重试连接/);
});

test('registration details show the selected directory in management while the bubble stays concise', () => {
  const directory = 'Z:\\自定义 数据目录\\桌宠 资料\\codex-maid-chat';
  const state = { initialized: true, ready: false, desktopProject: { registrationRequired: true }, project: { directory } };
  assert.ok(view.readinessText(state, english, { includeProjectDirectory: true }).includes(`Project directory：${directory}`));
  assert.equal(view.readinessText(state, english).includes(directory), false);
});

test('partial historical grouping is visible even when new chat is ready', () => {
  const state = { initialized: true, ready: true, desktopProject: { desktopRegistered: true, reconciliation: { needsReconciliation: true } } };
  assert.match(view.readinessText(state), /部分旧对话尚未归入桌宠项目.*重试/);
  assert.match(view.readinessText(state, english), /older conversations.*reconcile again/);
});

test('dream estimates and shared observations are distinguished without a hard-cap promise', () => {
  const result = view.dreamPresentation({ state: 'candidate', budget: { targetPoints: 15, estimatedPoints: 2.125, reservedPoints: 3, method: 'uncalibrated-small-task-allowance' },
    observation: { sameWindowChange: 4, attribution: 'shared' }, candidates: [{ jobId: 'synthetic', status: 'candidate', content: 'Synthetic correction' }] }, english);
  assert.deepEqual(result.metrics, [['Estimated task target', '15 percentage points'], ['Estimated usage', '2.13 percentage points'], ['Accumulated estimate', '3 percentage points'], ['Total change in this quota window', '4 percentage points']]);
  assert.match(result.observation, /other activity/);
  assert.match(result.estimateNote, /No comparable observations/);
  assert.equal(result.candidates[0].label, 'Awaiting verification at the next handoff');
  assert.doesNotMatch(JSON.stringify(result), /guaranteed|hard cap|Adopt after verification/);
});

test('local duplicate checks cannot promise that a memory revision will be adopted', () => {
  const result = view.dreamPresentation({ state: 'completed', result: { candidates: [{ ref: 'V-synthetic@1' }], duplicates: [{}], expired: [], invalidReferences: [] } }, english);
  assert.deepEqual(result.candidates, []);
  assert.ok(result.checks.includes('Duplicate entries：1'));
  assert.ok(result.checks.includes('Local check results do not directly modify saved memory.'));
  assert.doesNotMatch(JSON.stringify(result), /next handoff|Adopted/);
});

test('unknown dream execution requires reconciliation rather than a second run', () => {
  const result = view.dreamPresentation({ state: 'unknown', observation: { sameWindowChange: null, attribution: 'unknown' } }, english);
  assert.equal(result.unknown, true);
  assert.match(result.detail, /does not resend/);
  assert.deepEqual(result.metrics.at(-1), ['Total change in this quota window', 'Unknown']);
});

test('adopted and invalidated candidates remain distinct', () => {
  const result = view.dreamPresentation({ state: 'completed', candidates: [{ jobId: 'one', status: 'adopted', content: 'one' }, { jobId: 'two', status: 'discarded', content: 'two' }] }, english);
  assert.deepEqual(result.candidates.map(candidate => candidate.label), ['Adopted', 'No longer applicable']);
});

test('retrieval health does not turn missing semantic coverage into ready', () => {
  assert.deepEqual(view.searchPresentation('ready', english), [['Lexical search', 'Ready'], ['Semantic search', 'Lexical fallback'], ['Index coverage', 'Ready']]);
  assert.deepEqual(view.searchPresentation({ lexical: 'ready', semantic: 'loading', index: 'partial' }, english), [['Lexical search', 'Ready'], ['Semantic search', 'Loading'], ['Index coverage', 'Partial coverage']]);
  assert.deepEqual(view.searchPresentation({ lexical: 'ready', semantic: 'ready', index: 'ready' }, english), [['Lexical search', 'Ready'], ['Semantic search', 'Ready'], ['Index coverage', 'Ready']]);
  assert.deepEqual(view.searchPresentation({ lexical: 'ready', semantic: 'ready', index: 'ready', pendingVectors: 3, vectorCoverage: 'partial' }, english), [['Lexical search', 'Ready'], ['Semantic search', 'Partial coverage'], ['Index coverage', 'Ready']]);
});

test('normal readiness no longer claims an unverified generation hard limit', () => {
  assert.equal(view.readinessText({ initialized: true, ready: false }, english), 'Sending is unavailable. Check readiness for details.');
});
test('saved pending memory is waiting for the next message, not an unverified feature', () => {
  const result=view.memorySyncPresentation({initialized:true,ready:true,memory:{pendingSync:true}},english);
  assert.equal(result.state,'pending-next-request');assert.equal(result.label,'Waiting for the next message');assert.match(result.detail,/Memory is saved/);assert.doesNotMatch(result.detail,/lost|Not verified/);
});
test('memory sync distinguishes disconnected, restored checking, acknowledged and confirmed failure', () => {
  const base={initialized:true,ready:true,connection:{state:'ready'},memory:{pendingSync:false}};
  assert.equal(view.memorySyncPresentation({...base,ready:false,connection:{state:'idle'}},english).label,'Not connected');
  assert.equal(view.memorySyncPresentation({...base,ready:false,unknownExecution:true},english).label,'Checking');
  assert.equal(view.memorySyncPresentation(base,english).label,'Synced with a request');
  assert.match(view.memorySyncPresentation(base,english).detail,/does not guarantee/);
  assert.equal(view.memorySyncPresentation({...base,memory:{sync:{state:'failed',confirmed:false}}},english).label,'Checking');
  assert.equal(view.memorySyncPresentation({...base,memory:{sync:{state:'failed',confirmed:true}}},english).label,'Synchronization failed');
  assert.equal(view.memorySyncPresentation({...base,memory:{pendingSync:true,sync:{state:'synced',confirmed:true}}},english).label,'Waiting for the next message');
});
test('partial candidate adoption, scan coverage and synthetic benefit are explicit', () => {
  const result=view.dreamPresentation({state:'partial',catalog:{scanned:40,total:120,scanComplete:false},budget:{sampleCount:3},benefit:{sample:'synthetic',beforeDuplicateItems:5,afterDuplicateItems:2,linkedScopes:2},candidates:[{jobId:'D-synthetic',content:'Synthetic organization',sources:['F-one@1','C-one/M1'],scope:{modules:['facts']},adoption:{state:'partial',applied:[{ref:'F-one@2'}],invalidated:[{ref:'F-two@1'}]}}]},english);
  assert.equal(result.candidates[0].label,'Partly adopted; remaining items are no longer applicable');assert.equal(result.candidates[0].sources.length,2);assert.match(result.coverage.join(' '),/40 \/ 120/);assert.match(result.coverage.join(' '),/remain unchecked/);assert.match(result.estimateNote,/3/);assert.match(result.benefits.join(' '),/synthetic/);assert.match(result.benefits.join(' '),/do not guarantee/);
  assert.deepEqual(view.dreamPresentation({benefit:{sample:'unknown',beforeDuplicateItems:3,afterDuplicateItems:0}},english).benefits,[]);
});
test('shared calibration and adoption counters never imply exact task cost or answer-quality gains', () => {
  const result=view.dreamPresentation({budget:{method:'shared-window-high-water-plus-margin',sampleCount:5,calibration:{attribution:'shared',exactTaskCostKnown:false}},benefit:{sample:'observed',modelCalls:4,candidates:2,adopted:1,unknown:1,adoptionRate:.5,semanticBenefitVerified:false}},english);
  assert.match(result.estimateNote,/Comparable observations：5/);assert.match(result.estimateNote,/cannot establish this task/);assert.match(result.benefits.join(' '),/Model requests sent：4/);assert.match(result.benefits.join(' '),/Candidate adoption rate：50%/);assert.match(result.benefits.join(' '),/do not guarantee better replies/);
});
