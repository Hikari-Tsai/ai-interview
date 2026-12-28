import {test,expect} from '@playwright/test';

test('math typography keeps a subscript smaller and attached to its base on mobile',async({page})=>{
 await page.setViewportSize({width:390,height:960});
 await page.goto('/zh-TW/questions/Q0320/?ready=1');
 await page.locator('#answer-button:not([disabled])').click();
 await page.evaluate(()=>document.fonts.ready);
 const dimensions=await page.locator('.katex').evaluateAll(elements=>{
  const math=elements.find(el=>el.querySelector('annotation')?.textContent?.replace(/[{}]/g,'')==='p_I')!;
  const glyphs=[...math.querySelectorAll('.katex-html .mathnormal')];
  const base=glyphs.find(el=>el.textContent==='p')!,sub=glyphs.find(el=>el.textContent==='I')!;
  return {baseFont:parseFloat(getComputedStyle(base).fontSize),subFont:parseFloat(getComputedStyle(sub).fontSize),baseTop:base.getBoundingClientRect().top,subTop:sub.getBoundingClientRect().top};
 });
 expect(dimensions.subFont).toBeLessThan(dimensions.baseFont);
 expect(Math.abs(dimensions.subTop-dimensions.baseTop)).toBeLessThan(dimensions.baseFont);
});

for(const locale of ['zh-TW','en','ja']){
 test(`question title formulas fit mobile headings (${locale})`,async({page})=>{
  await page.setViewportSize({width:320,height:960});
  // Only the English Q0389 title keeps "<100 ms"; the translations spell it out in words.
  for(const id of ['Q0001','Q0113','Q0210',...(locale==='en'?['Q0389']:[])]){
   await page.goto(`/${locale}/questions/${id}/`);
   await expect(page.locator('#question-title .katex')).toHaveCount(1);
   await expect(page.locator('#question-title p, #question-title .katex-error')).toHaveCount(0);
   await page.evaluate(()=>document.fonts.ready);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  await page.goto(`/${locale}/questions/Q0494/`);
  await expect(page.locator('#question-title .katex')).toHaveCount(0);
 });
}
