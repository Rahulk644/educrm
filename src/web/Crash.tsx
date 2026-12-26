import { Component } from 'react';
import type { ReactNode } from 'react';

/** If a screen fails, say so and offer the way back. A blank page helps nobody. */
export class Crash extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="gate">
        <div className="empty">
          <h2>This screen stopped working</h2>
          <p>Nothing you sent is lost. Load it again to go on.</p>
          <button className="btn primary" onClick={() => location.reload()}>Load again</button>
        </div>
      </main>
    );
  }
}
