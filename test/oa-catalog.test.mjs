import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolvedCopies} from '../oa.mjs';
test('PMC の公開カタログでは同じ ID の本文のみを選び、補足 PDF は選ばない',async()=>{
  const p={pdfUrls:['https://pmc.ncbi.nlm.nih.gov/articles/PMC123456/pdf/']};
  const urls=await resolvedCopies(p,async url=>{
    assert.ok(url.startsWith('https://pmc-oa-opendata.s3.amazonaws.com/?list-type=2&prefix=PMC123456.'));
    return new Response('<Key>PMC123456.1/PMC123456.1.pdf</Key><Key>PMC123456.2/PMC123456.2.pdf</Key><Key>PMC123456.3/supplement.pdf</Key><Key>PMC123456.4/PMC123456.1.pdf</Key><Key>PMC789.5/PMC789.5.pdf</Key>');
  });
  assert.ok(urls[0].endsWith('PMC123456.2/PMC123456.2.pdf'));
  assert.equal((await resolvedCopies(p,async()=>{throw Error('timeout')}))[0],p.pdfUrls[0]);
  assert.deepEqual(await resolvedCopies({...p,is_oa:false}),[]);
});
