#!/usr/bin/env node
const fs = require('fs');

function fail(message) {
  console.error('APP UI SYSTEM TEST FAILED: ' + message);
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

const app = fs.readFileSync('perm-app.html', 'utf8');
const styleStart = app.indexOf('<style id="app-minimal-system">');
const styleEnd = app.indexOf('</style>', styleStart);
const styles = app.slice(styleStart, styleEnd);

assert(styleStart >= 0 && styleEnd > styleStart, 'shared minimal design system is missing');
for (const tab of ['plans', 'showcase']) {
  const section = app.split('id="tab-' + tab + '"')[1]?.split('</section>')[0];
  assert(section?.includes('class="page-intro page-intro-light"'), tab + ' light page header missing');
}
assert(app.includes("openHomeDrawerFeature('showcase')"), 'showcase is missing from the main workbench menu');
assert(app.includes('技术，是一切发型设计的基础。') && app.includes('我们用专业技术，让每一次设计都更稳定、更适合、更有品质。'), 'full brand culture copy is missing from the home page');
assert(styles.includes('font-size:35px') && styles.includes('font-size:33px'), 'home brand title size is not protected');
assert(styles.includes('visibility:hidden') && styles.includes('pointer-events:none'), 'closed desktop drawer can remain visible or clickable');
assert(styles.includes('left:max(16px, calc(50% - 224px))'), 'fixed navigation is not aligned to the centered app shell');
assert(app.includes('class="identity-kicker"') && app.includes('identity-secondary'), 'login and registration hierarchy is not using the shared modal system');
assert(styles.includes('input:not([type=checkbox]):not([type=radio])'), 'registration checkboxes can inherit full-size text input styles');
assert(app.includes('class="hair-modal-shell"') && app.includes('class="hair-modal-footer"'), 'hair analysis shell and footer are not unified');
assert(app.includes('class="hair-view-switch"') && app.includes("window.switchHairView = function(view)"), 'hair form and task views are not separated');
assert(app.includes('id="hair-form-flow"') && app.includes('class="hair-tasks-intro"'), 'hair workflow panels are missing');
assert(app.includes('class="hair-rod-row"') && styles.includes('grid-template-columns:1fr 1fr !important'), 'mobile rod inputs are still using the cramped five-column layout');
assert(app.includes('const HAIR_PHOTO_ANALYSIS_VISIBLE = false;') && app.includes('if (HAIR_PHOTO_ANALYSIS_VISIBLE) {'), 'hair photo analysis is not hidden behind the recovery switch');
assert(app.includes('步骤2 · 发质诊断（三段式填写）') && !app.includes('步骤2 · 发质诊断（三段式填写+上传照片）'), 'hair diagnosis heading still asks employees to upload a photo');
// The old literal timer assertion did not protect authentication ordering.
const restoreStart = app.indexOf("  var startupSavedPage =");
const restoreEnd = app.indexOf("  // === 安装引导", restoreStart);
assert(restoreStart >= 0 && restoreEnd > restoreStart, 'saved-page restoration missing');
let verified = false, restored = 0;
const deferred = [], restoreContext = {
  sessionStorage: { getItem: () => 'hair' },
  verifiedEmployeeSession: () => verified,
  setTimeout: callback => deferred.push(callback),
};
require('node:vm').createContext(restoreContext);
require('node:vm').runInContext(app.slice(restoreStart, restoreEnd), restoreContext);
restoreContext.restoreSavedPage();
assert(deferred.length === 0, 'unverified saved hair must not schedule rendering');
verified = true; restoreContext.restoreSavedPage();
assert(deferred.length === 1 && restored === 0, 'hair restore must be deferred until renderer registration');
restoreContext.showHairAnalysisPage = () => restored++;
deferred.shift()();
assert(restored === 1, 'verified saved hair must restore after initialization');
restoreContext.restoreSavedPage();
assert(deferred.length === 0, 'restoration must not rebuild unsaved input on reauthentication');
assert(app.includes('class="hair-archive-section"') && app.includes('class="profile-record"'), 'customer archive content is missing shared section styles');
assert(styles.includes('.hair-task-card') && styles.includes('.hair-local-record'), 'hair task and local record surfaces are not covered');
assert(styles.includes('.hair-analysis .chip.active') && styles.includes('.hair-analysis .chip.active::after') && styles.includes('background:var(--ui-black) !important'), 'hair analysis controls do not expose a strong selected state');
assert(app.includes("el.classList.add('selected')") && styles.includes('label[data-name="fb-hair"].selected'), 'follow-up rating selection is not visually explicit');

console.log('app UI system test ok');
