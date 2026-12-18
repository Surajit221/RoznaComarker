import { ComponentFixture, TestBed } from '@angular/core/testing';

import { TncPage } from './tnc-page';

describe('TncPage', () => {
  let component: TncPage;
  let fixture: ComponentFixture<TncPage>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TncPage]
    })
    .compileComponents();

    fixture = TestBed.createComponent(TncPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('has no leftover Indonesian words', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/gu, ' ');
    expect(text).not.toMatch(/\bini\b/u);
    expect(text).toContain('accounts that violate these Terms.');
    expect(text).toContain('if these Terms are breached.');
  });
});
