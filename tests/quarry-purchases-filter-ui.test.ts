import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

/** The Suppliers screen's purchase history uses the same filter block as the company Load History (approved mockup output/quarry-purchases-filter-mockup.html). */
const source=readFileSync('src/ui/screens/QuarryPurchasesScreen.tsx','utf8');
describe('Suppliers purchase history filter',()=>{
  it('reuses the shared supplier-load filter, with the group, status, project, location, supplier, driver and material controls',()=>{
    expect(source).toContain('filterSupplierLoads(purchases');
    for(const text of ['Find supplier purchases','Under supplier','Under project','Cancelled (','label="Project"','label="Supplier"','label="Driver name"','label="Material name"','Search purchase','Clear filters','<LocationFilter'])expect(source).toContain(text);
  });
  it('keeps Delivered material totals unfiltered, as its note says',()=>{
    expect(source).toContain('Not affected by the search and date filters below.');
    expect(source).toContain('summarizeSupplierDeliveries(purchases');
  });
  it('hides diesel, bitumen and stock batches when a filter they cannot match is set',()=>{
    expect(source).toContain('const hideBatches=Boolean(picked.project||picked.location||picked.driver||picked.material)||picked.status===\'cancelled\'');
  });
});
