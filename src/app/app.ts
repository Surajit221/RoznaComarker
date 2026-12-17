import { Component, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { UpdateBanner } from './core/app-update/update-banner';
import { AccountChangedNotice } from './core/account-scope/account-changed-notice';
import { SessionEnd } from './core/account-scope/session-end';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, UpdateBanner, AccountChangedNotice],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected readonly title = signal('rozna-comarker-fe');
  constructor() { inject(SessionEnd).start(); }
}
