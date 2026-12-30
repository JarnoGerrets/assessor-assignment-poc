// Keep the app's bootstrap, timers and HTTP adapter. Each scenario supplies its own
// window.test and fetch responses, then drives domain hints and reconnects explicitly.
export async function installLiveFixture(page) {
  await page.route('**/vendor/**/signalr.min.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.addInitScript(() => {
    window.signalR = {
      LogLevel: {},
      HubConnectionBuilder: class {
        state = 'Disconnected';
        withUrl() { return this; }
        withAutomaticReconnect() { return this; }
        configureLogging() { return this; }
        build() { return this; }
        on(name, handler) { this[name] = handler; }
        off(name) { delete this[name]; }
        onreconnecting(handler) { this.lost = handler; }
        onclose() {}
        invoke() { return true; }
        start() {
          this.state = 'Connected';
          test.previous = test.change;
          test.change = this.Changed;
          test.reconnect = () => { this.lost(); this.Ready(true); };
          this.Ready(true);
        }
        stop() {}
      },
    };
  });
  await page.clock.install({ time: new Date('2026-01-01T10:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T10:01:00Z'));
}
