const { app, BrowserWindow } = require('electron');

app.setPath('userData', process.argv[2]);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 480, height: 240 });
  await window.loadURL(
    'data:text/html,<title>Quick Add focus fixture</title><input aria-label="Editor" value="before after" autofocus>',
  );
});
app.on('window-all-closed', () => app.quit());
