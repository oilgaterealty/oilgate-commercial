import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCostSummary, overallRepairBudget, planStepBudgets } from '../src/acquisitions/lib/dealplan.js';

for (const label of ['Laundry equipment', 'Washer installation', 'Dryer installation']) {
  test(`repair summary counts systems cost "${label}" only once`, () => {
    // Synthetic budget: unit work + building + setup + two laundry items + contingency.
    const plan = {
      units: [{ id: '1', rehab: 1000, ready: 1 }],
      costs: [
        { label: 'Roof repair', group: 'systems', cost: 2000 },
        { label, group: 'systems', cost: 3000 },
        { label: 'Laundry supplies', group: 'laundry', cost: 400 },
        { label: 'Permit filing', group: 'permits', cost: 500 },
      ],
      contingency: 600,
    };
    const summary = buildCostSummary({ units: 1 }, plan);
    assert.equal(summary.total, 7500);
    assert.equal(summary.total, overallRepairBudget(plan));
    assert.equal(summary.total, planStepBudgets(plan).total);
    assert.equal(summary.rehabTotal, 6900);
    assert.equal(summary.heading, 'Repair budget $7,500');
    assert.equal(summary.lines.reduce((sum, line) => sum + line.amount, 0), summary.total);
    const building = summary.lines.find((line) => line.key === 'building');
    assert.equal(building.amount, 2000);
    assert.deepEqual(building.items.map((item) => item.label), ['Roof repair']);
    assert.deepEqual(summary.laundryItems.map((item) => item.label), [label, 'Laundry supplies']);
    const displayedItems = summary.lines.flatMap((line) => line.items || [line]);
    assert.equal(displayedItems.filter((item) => item.label === label || item.title === label).length, 1);
  });
}
