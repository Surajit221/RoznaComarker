import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ImageQualityChecklist } from './image-quality-checklist';
import type { ImagePreflightResult } from '../../services/image-preflight.service';
describe('ImageQualityChecklist progress',()=>{
  const pending:ImagePreflightResult={ready:false,basicChecksPassed:true,sourceReadRequired:true,sourceReadStatus:'CHECKING',
    checks:[{id:'handwritingReadability',label:'Handwriting readability',required:true,status:'checking'}],
    processingProgress:{status:'processing',stage:'source',percent:60,message:'Reading handwriting and verifying readability',active:true,completed:false,failed:false}};
  it('shows indeterminate preparation before any server result',()=>{
    const fixture=TestBed.createComponent(ImageQualityChecklist);
    fixture.componentRef.setInput('checking',true);fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Preparing image');expect(fixture.nativeElement.textContent).not.toContain('%');
    fixture.componentRef.setInput('queued',true);fixture.detectChanges();expect(fixture.nativeElement.textContent).toContain('Waiting for the previous file');
  });
  it('keeps active preflight indeterminate without elapsed-time stage guesses or duplicate checklist',fakeAsync(()=>{
    const fixture=TestBed.createComponent(ImageQualityChecklist);
    fixture.componentRef.setInput('checking',true);fixture.componentRef.setInput('result',pending);fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="progressbar"]').getAttribute('aria-valuenow')).toBeNull();
    expect(fixture.nativeElement.querySelector('[role="progressbar"]').getAttribute('aria-valuetext')).toBe(pending.processingProgress!.message);
    expect(fixture.nativeElement.querySelectorAll('ul')).toHaveSize(1);
    tick(120000);fixture.detectChanges();expect(fixture.nativeElement.textContent).not.toContain('%');
    expect(fixture.nativeElement.textContent).toContain('Submission stays disabled until all checks pass.');
    expect(fixture.nativeElement.textContent).not.toContain('crossed-out');fixture.destroy();
  }));
  for(const status of ['PASSED','FAILED_IMAGE','FAILED_SERVICE'] as const)it('preserves check result and stops activity for '+status,()=>{
    const fixture=TestBed.createComponent(ImageQualityChecklist),passed=status==='PASSED';
    const message=passed?'The handwriting can be read for assessment.':status==='FAILED_IMAGE'?'Please upload a clearer image.':'Verification is temporarily unavailable.';
    fixture.componentRef.setInput('checking',false);fixture.componentRef.setInput('result',{...pending,ready:passed,sourceReadStatus:status,message,
      checks:[{...pending.checks[0],status:passed?'pass':status==='FAILED_IMAGE'?'fail':'unavailable',message}],
      processingProgress:{status:passed?'completed':'failed',stage:passed?'completed':'failed',percent:passed?100:60,message:passed?'Ready to submit':message,active:false,completed:passed,failed:!passed}});fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(message);
    expect(fixture.nativeElement.querySelector('.reading-spinner')).toBeNull();
    expect(fixture.nativeElement.querySelector('section').getAttribute('aria-busy')).toBe('false');
    expect(fixture.nativeElement.textContent).toContain(passed?'100%':message);
    if(!passed)expect(fixture.nativeElement.textContent).not.toContain('100%');
  });
});

describe('ImageQualityChecklist wording for typed and handwritten pages',()=>{
  const NO_WRITING="We couldn't find any readable writing on this page. Upload a clear photo or file of the student's work.";
  const failed=(code:string,message:string):ImagePreflightResult=>({ready:false,basicChecksPassed:true,sourceReadRequired:true,sourceReadStatus:'FAILED_IMAGE',
    sourceReadErrorCode:code,message,checks:[{id:'handwritingReadability',label:'Writing can be read',required:true,status:'fail',message}]});
  const render=(result:ImagePreflightResult,checking=false)=>{
    const fixture=TestBed.createComponent(ImageQualityChecklist);
    fixture.componentRef.setInput('checking',checking);fixture.componentRef.setInput('result',result);fixture.detectChanges();return fixture;
  };
  it('a page with no readable writing says so, not "Needs a clearer image"',()=>{
    const text=render(failed('OCR_GPT_SOURCE_NO_WRITING',NO_WRITING)).nativeElement.textContent;
    expect(text).toContain('Writing can be read — No readable writing found');
    expect(text).toContain(NO_WRITING);
    expect(text).not.toContain('Needs a clearer image');
  });
  it('any other unreadable page still asks for a clearer image',()=>{
    const text=render(failed('OCR_GPT_SOURCE_UNCERTAIN','Some handwriting could not be read confidently. Please upload a clearer image.')).nativeElement.textContent;
    expect(text).toContain('Needs a clearer image');
    expect(text).not.toContain('No readable writing found');
  });
  it('the reading step is worded for typed and handwritten pages alike',()=>{
    const fixture=render({ready:false,basicChecksPassed:true,sourceReadRequired:true,sourceReadStatus:'CHECKING',
      checks:[{id:'handwritingReadability',label:'Writing can be read',required:true,status:'checking'}]},true);
    const element:HTMLElement=fixture.nativeElement;
    expect(element.querySelector('[role="progressbar"]')!.getAttribute('aria-label')).toBe('Checking that the writing can be read');
    expect(element.querySelector('.reading-stage')!.textContent!.trim()).toBe('Image checks passed. Reading the page...');
    expect(element.querySelector('.status')!.textContent!.trim()).toBe('Checking that the writing can be read...');
    expect(element.textContent!.toLowerCase()).not.toContain('handwriting');
  });
});
