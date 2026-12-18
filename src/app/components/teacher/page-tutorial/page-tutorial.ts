import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewEncapsulation, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Subscription } from 'rxjs';
import { PageTutorial, tutorialUrl } from './page-tutorials';

const ESCAPE_MESSAGE = 'rubrilo-tutorial:escape';
/** Added to the copy in memory only: once Play is clicked the focus is in the player, where the page never sees an Escape. */
const ESCAPE_LISTENER = `<script>addEventListener('keydown',function(e){if(e.key==='Escape')parent.postMessage('${ESCAPE_MESSAGE}','*')})</script>`;

/**
 * The floating "Tutorial" button of a teacher page and its player. Nothing is loaded before the click. The file is fetched and shown from a
 * blob: address, because the site's own X-Frame-Options: DENY also refuses its own pages in an iframe. The sandbox allows scripts only: the
 * player has an opaque origin and cannot reach the teacher's session. Closing removes the iframe, which ends the sound.
 * Not encapsulated: the button hides itself by what else is open in the body (see the CSS); every class starts with page-tutorial.
 */
@Component({
  selector: 'app-page-tutorial',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  templateUrl: './page-tutorial.html',
  styleUrl: './page-tutorial.css',
  host: { '(document:click)': 'onDocumentClick($event)' },
})
export class PageTutorialLauncher implements OnDestroy {
  readonly tutorials = input.required<PageTutorial[]>();

  readonly menuOpen = signal(false);
  readonly current = signal<PageTutorial | null>(null);
  readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  readonly src = signal<SafeResourceUrl | null>(null);

  private readonly http = inject(HttpClient);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly launcher = viewChild.required<ElementRef<HTMLElement>>('launcher');
  private readonly button = viewChild.required<ElementRef<HTMLButtonElement>>('button');
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly closeButton = viewChild.required<ElementRef<HTMLButtonElement>>('closeButton');
  private readonly frame = viewChild<ElementRef<HTMLIFrameElement>>('frame');
  private request: Subscription | null = null;
  private blobUrl: string | null = null;
  private savedOverflow: string | null = null;

  constructor() {
    // Another page (other tutorials): what is open belongs to the page left behind.
    effect(() => { this.tutorials(); untracked(() => { this.menuOpen.set(false); this.close(); }); });
  }

  ngOnDestroy(): void { this.release(); }

  onButton(): void {
    const tutorials = this.tutorials();
    if (tutorials.length > 1) this.menuOpen.update(open => !open); else this.open(tutorials[0]);
  }
  onDocumentClick(event: Event): void {
    if (this.menuOpen() && !this.launcher().nativeElement.contains(event.target as Node)) this.menuOpen.set(false);
  }
  closeMenu(event: Event): void {
    if (!this.menuOpen()) return;
    event.stopPropagation();
    this.menuOpen.set(false);
    this.button().nativeElement.focus();
  }

  open(tutorial: PageTutorial): void {
    this.menuOpen.set(false);
    this.current.set(tutorial);
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) dialog.showModal();
    this.closeButton().nativeElement.focus();
    if (this.savedOverflow === null) {
      this.savedOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
    }
    this.load();
  }

  load(): void {
    const tutorial = this.current();
    if (!tutorial) return;
    this.dropPlayer();
    this.state.set('loading');
    this.request = this.http.get(tutorialUrl(tutorial), { responseType: 'text' }).subscribe({
      next: html => {
        // A missing file is answered with the app's own page (status 200) by both servers.
        if (!html.includes('id="vo"')) { this.state.set('error'); return; }
        this.blobUrl = URL.createObjectURL(new Blob([html, ESCAPE_LISTENER], { type: 'text/html;charset=utf-8' }));
        this.src.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.blobUrl));
        this.state.set('ready');
        window.addEventListener('message', this.onMessage);
      },
      error: () => this.state.set('error'),
    });
  }

  /** X, the backdrop, Escape (here or in the player) and leaving the page. */
  close(): void {
    const dialog = this.dialog().nativeElement;
    if (!dialog.open && !this.current()) return;
    if (dialog.open) dialog.close();
    this.release();
    this.button().nativeElement.focus();
  }
  onCancel(event: Event): void { event.preventDefault(); this.close(); }
  /** The dialog element itself is only its edge and backdrop: the content sits in inner boxes. */
  onDialogClick(event: MouseEvent): void { if (event.target === this.dialog().nativeElement) this.close(); }
  onEdge(end: boolean): void { (end ? this.closeButton() : this.frame() ?? this.closeButton()).nativeElement.focus(); }

  private readonly onMessage = (event: MessageEvent): void => {
    const player = this.frame()?.nativeElement.contentWindow;
    if (player && event.source === player && event.data === ESCAPE_MESSAGE) this.close();
  };

  private release(): void {
    this.dropPlayer();
    this.current.set(null);
    if (this.savedOverflow !== null) { document.documentElement.style.overflow = this.savedOverflow; this.savedOverflow = null; }
  }
  private dropPlayer(): void {
    this.request?.unsubscribe(); this.request = null;
    window.removeEventListener('message', this.onMessage);
    this.src.set(null);
    if (this.blobUrl) { URL.revokeObjectURL(this.blobUrl); this.blobUrl = null; }
  }
}
