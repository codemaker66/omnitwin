// ---------------------------------------------------------------------------
// One thing the bridge shows Studio, and in its place, for as long as a test
// asks for it, a scene: the same thing as the bridge would show it then.
// ---------------------------------------------------------------------------

interface Source<Given> { get(): Given; subscribe(listener: (given: Given) => void): () => void }

export class Shown<Given> {
  private scene: Given | null = null;
  private source: Source<Given> | null = null;
  private readonly watching = new Set<(given: Given) => void>();

  /** `heard` is told of everything that is shown, a scene among it. */
  constructor(private readonly heard: (given: Given) => void) {}

  /** What Studio is handed in place of the bridge's own. */
  over(source: Source<Given>): Source<Given> {
    this.source = source;
    source.subscribe((given) => {
      this.heard(given);
      if (this.scene === null) for (const listener of [...this.watching]) listener(given);
    });
    return {
      get: () => this.scene ?? source.get(),
      subscribe: (listener) => {
        this.watching.add(listener);
        listener(this.scene ?? source.get());
        return () => { this.watching.delete(listener); };
      },
    };
  }

  /** The scene from now on; with null the bridge's own again. */
  show(scene: Given | null): void {
    this.scene = scene;
    const now = scene ?? this.source?.get();
    if (now === undefined) return;
    this.heard(now);
    for (const listener of [...this.watching]) listener(now);
  }

  /** The page is loaded again, and nothing is shown yet. */
  empty(): void {
    this.watching.clear();
    [this.scene, this.source] = [null, null];
  }
}
