"""Optional true Chromium/Chrome/Edge end-to-end acceptance; NOT an offline DOM double.
Requires Python Playwright and an installed browser. No installation/network here.
Usage: python3 qa/browser_acceptance.py [--channel chrome|msedge] [--output /tmp/...]
Screenshots are actual browser captures ONLY when this program runs successfully.
Inspect captures manually for readability/occlusion before scoring V1/V2/V3.
"""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
D = ROOT / 'data' / 'test-cases'
parser = argparse.ArgumentParser()
parser.add_argument('--channel', choices=['chrome','msedge'])
parser.add_argument('--output',type=Path,default=Path('browser-qa-output'))
args=parser.parse_args()
args.output.mkdir(parents=True,exist_ok=True)
results=[]

with sync_playwright() as p:
    kwargs={'headless':True}
    if args.channel: kwargs['channel']=args.channel
    browser = p.chromium.launch(**kwargs)
    for width,height in [(1440,900),(390,844)]:
        context=browser.new_context(viewport={'width':width,'height':height},device_scale_factor=1,offline=True)
        page=context.new_page()
        errors=[]; remote=[]
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.on('console', lambda msg: errors.append(msg.text) if msg.type=='error' else None)
        page.on('request', lambda req: remote.append(req.url) if req.url.startswith(('http://','https://','ws://','wss://')) else None)
        page.goto((ROOT/'reference'/'index.html').as_uri(),wait_until='load')
        q=lambda i:page.locator('#'+i)
        def val(id,want): expect(q(id)).to_have_text(want)
        def nums(want):
            for id,text in want.items():val(id,text)
        def filters(device,a,b):
            q('device').select_option(device);q('from').fill(a);q('to').fill(b)
        def upload(path):
            q('csv').set_input_files(str(path));expect(q('import-status')).to_contain_text('CSV 导入成功')
        def snapshot():
            return {'filters':[q(x).input_value() for x in ('device','from','to')],
                    'text':[q(x).text_content() for x in ('source','scope','a-rate','b-rate','effect','lift','total','interval','table-an','table-ak','table-bn','table-bk')],
                    'geometry':[q(x).get_attribute('style') for x in ('a-bar','b-bar','ci-band','ci-point')],
                    'trends':[q(x).get_attribute('d') for x in ('trend-a','trend-b')],
                    'details':q('strata-rows').inner_html()}
        def layout(case):
            dims=page.evaluate('''() => ({inner:innerWidth,scroll:document.documentElement.scrollWidth,body:document.body.scrollWidth})''')
            assert dims['scroll']<=width+1 and dims['body']<=width+1,(width,case,dims)
            # Check visible essential controls stay horizontally inside viewport and have positive geometric area.
            for id in ['reset','device','from','to','a-rate','b-rate','effect','lift','rate-chart','interval']:
                rect=q(id).bounding_box();assert rect and rect['width']>0 and rect['height']>0,(width,case,id,rect)
                assert rect['x']>=-1 and rect['x']+rect['width']<=width+1,(width,case,id,rect)
            page.screenshot(path=str(args.output/f'{width}-{case}.png'),full_page=True,animations='disabled')
            results.append({'width':width,'case':case,'horizontal_overflow':dims,'screenshot':f'{width}-{case}.png'})
        baseline={'a-rate':'11.00%','b-rate':'13.00%','effect':'+2.00 pp','lift':'+18.18%','total':'4,000'}
        nums(baseline);expect(q('ci-zero')).to_be_visible();expect(q('verdict')).to_have_class('verdict neutral')
        layout('baseline')
        # Real keyboard navigation: skip link and reset button can receive focus; Enter triggers normal button action.
        page.keyboard.press('Tab')
        assert page.evaluate('document.activeElement.tagName') in ('A','BUTTON','INPUT','SELECT')
        q('reset').focus();page.keyboard.press('Enter');nums(baseline)
        filters('mobile','2026-12-02','2026-12-03');nums({'a-rate':'9.50%','b-rate':'12.33%','effect':'+2.83 pp','lift':'+29.82%','table-an':'600','table-bn':'600','table-ak':'57','table-bk':'74'})
        expect(q('trend-first')).to_have_text('2026-12-02');expect(q('trend-last')).to_have_text('2026-12-03');expect(q('ci-zero')).to_be_visible();expect(q('verdict')).to_have_class('verdict neutral');layout('combined')
        q('reset').focus();page.keyboard.press('Enter');nums(baseline)
        # Browser's native File API receives actual files (set_input_files, no mock File objects).
        upload(ROOT/'data'/'experiment.csv');nums(baseline)
        upload(D/'valid-replacement.csv');nums({'a-rate':'15.00%','b-rate':'20.00%','effect':'+5.00 pp','lift':'+33.33%'})
        filters('mobile','2026-12-05','2026-12-05');nums({'a-rate':'20.00%','b-rate':'25.00%','effect':'+5.00 pp','lift':'+25.00%'})
        before=snapshot()
        for file in ('invalid-buyers.csv','invalid-duplicate.csv','invalid-date.csv'):
            q('csv').set_input_files(str(D/file));expect(q('import-error')).to_contain_text('导入失败');expect(q('import-error')).to_be_visible();assert snapshot()==before,(width,file)
        filters('desktop','2026-12-05','2026-12-05');nums({'a-rate':'—','b-rate':'—','effect':'—','lift':'—','total':'0'});expect(q('trend-frame')).to_be_hidden();expect(q('ci-graphic')).to_be_hidden();layout('empty')
        q('reset').click();nums({'effect':'+5.00 pp','total':'400'})
        for name,want,verdict in [
                ('zero-denominator.csv',{'a-rate':'—','b-rate':'12.00%','effect':'—','lift':'—'},'missing'),
                ('missing-variant.csv',{'a-rate':'10.00%','b-rate':'—','effect':'—','lift':'—'},'missing'),
                ('sparse.csv',{'a-rate':'5.00%','b-rate':'10.00%','effect':'+5.00 pp','lift':'+100.00%'},'sparse'),
                ('baseline-zero-rate.csv',{'a-rate':'0.00%','b-rate':'10.00%','effect':'+10.00 pp','lift':'—'},'sparse')]:
            upload(D/name);nums(want);expect(q('ci-graphic')).to_be_hidden();expect(q('verdict')).to_have_class('verdict '+verdict)
        q('restore').click();nums(baseline)
        assert not errors,(width,errors);assert not remote,(width,remote)
        results.append({'width':width,'functional_checks':'PASS','console_errors':errors,'remote_requests':remote,'keyboard_focus_and_enter':'PASS'})
        context.close()
    print(json.dumps({'browser':browser.version,'offline':True,'results':results,'visual_readability_requires_manual_capture_review':True},indent=2,ensure_ascii=False))
    browser.close()
