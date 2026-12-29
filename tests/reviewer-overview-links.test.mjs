import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const reviewerSrc = readFileSync(join(repoRoot, 'src/acquisitions/views/Reviewer.jsx'), 'utf8');

function getOverviewSection(src) {
  const start = src.indexOf('id="sec-overview"');
  assert.notEqual(start, -1, 'Expected id="sec-overview" block in src/acquisitions/views/Reviewer.jsx');
  const end = src.indexOf('</section>', start);
  assert.notEqual(end, -1, 'Expected closing </section> for id="sec-overview"');
  return src.slice(start, end);
}

test('Reviewer OverviewCompareCard and OverviewPlanStepsCard use basePath instead of undefined root', () => {
  const overviewBlock = getOverviewSection(reviewerSrc);

  const compareCardMatch = overviewBlock.match(/<OverviewCompareCard\b[\s\S]*?\/>/);
  assert.ok(compareCardMatch, 'Expected <OverviewCompareCard ... /> in Reviewer overview');
  const compareCardTag = compareCardMatch[0];
  assert.match(compareCardTag, /offerHref=\{`\$\{basePath\}\/offers`\}/);
  assert.match(compareCardTag, /jumpTo\('offers',\s*basePath\)/);
  assert.doesNotMatch(compareCardTag, /\broot\b/);

  const planStepsMatch = overviewBlock.match(/<OverviewPlanStepsCard\b[\s\S]*?\/>/);
  assert.ok(planStepsMatch, 'Expected <OverviewPlanStepsCard ... /> in Reviewer overview');
  const planStepsTag = planStepsMatch[0];
  assert.match(planStepsTag, /planHref=\{`\$\{basePath\}\/offers`\}/);
  assert.match(planStepsTag, /jumpTo\('offers',\s*basePath\)/);
  assert.doesNotMatch(planStepsTag, /\broot\b/);
});
