import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  FFAlertComponent,
  FFBadgeCountComponent,
  FFBlankSlateComponent,
  FFButtonCloseComponent,
  FFButtonComponent,
  FFButtonExternalLinkComponent,
  FFSelectDirective,
} from '@felfhenor/ui';
import { NgSelectComponent } from '@ng-select/ng-select';
import { SearchService, type Result } from './search.service';
import { virtualGrid } from './virtual-grid';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    NgSelectComponent,
    FFAlertComponent,
    FFBadgeCountComponent,
    FFBlankSlateComponent,
    FFButtonCloseComponent,
    FFButtonComponent,
    FFButtonExternalLinkComponent,
    FFSelectDirective,
  ],
  host: {
    class: 'flex h-full flex-col',
    '(document:keydown)': 'onKey($event)',
  },
  templateUrl: './app.html',
})
export class App {
  protected readonly search = inject(SearchService);

  private readonly grid = viewChild.required<ElementRef<HTMLElement>>('grid');
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');
  private readonly searchBox = viewChild.required<ElementRef<HTMLInputElement>>('searchBox');

  protected readonly selected = signal<Result | null>(null);
  protected readonly copied = signal(false);

  protected readonly rows = virtualGrid(this.grid, computed(() => this.search.results().length));
  protected readonly visible = computed(() => {
    const w = this.rows();
    return this.search.results().slice(w.start, w.end);
  });

  protected readonly authorOptions = computed(() => [
    { label: 'All Authors', value: '' },
    ...this.search.authors().map((a) => ({ label: a, value: a })),
  ]);

  protected readonly similar = computed(() => {
    const s = this.search.similar();
    const sel = this.selected();
    return s && sel && s.index === sel.index ? s.results : null;
  });

  constructor() {
    void this.search.load();
  }

  protected setQuery(value: string) {
    this.search.setQuery(value);
    this.main().nativeElement.scrollTop = 0;
  }

  protected setAuthor(value: string) {
    this.search.author.set(value ?? '');
    this.main().nativeElement.scrollTop = 0;
  }

  protected open(result: Result) {
    this.selected.set(result);
    this.copied.set(false);
    this.search.findSimilar(result.index);
  }

  protected className(r: Result) {
    return `game-icon game-icon-${r.icon.id}`;
  }

  protected async copy(r: Result) {
    try {
      await navigator.clipboard.writeText(this.className(r));
      this.copied.set(true);
    } catch {
      /* clipboard blocked; the text box is selectable anyway */
    }
  }

  protected sourceUrl(r: Result) {
    return `https://game-icons.net/${r.icon.size}/${r.icon.author}/${r.icon.name}.html`;
  }

  protected onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      this.selected.set(null);
      return;
    }
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
      e.preventDefault();
      this.searchBox().nativeElement.focus();
    }
  }
}
