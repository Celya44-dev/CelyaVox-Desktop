/**
 * CelyaVox - Démarrage automatique à l'ouverture de session
 *
 * | Mode                          | Qui l'active                                   | Fréquence            |
 * |-------------------------------|------------------------------------------------|----------------------|
 * | Windows setup.exe / MSI       | l'installeur : HKLM\...\Run (tous utilisateurs)| à l'installation     |
 * | Linux .deb                    | le paquet : /etc/xdg/autostart (tous)          | à l'installation     |
 * | macOS (dmg/zip)               | l'application (Éléments de connexion)          | 1er lancement        |
 * | Linux AppImage                | l'application : ~/.config/autostart            | 1er lancement (*)    |
 * | Windows portable              | l'application : HKCU\...\Run (vrai .exe)       | 1er lancement        |
 * | Développement (electron .)    | l'application                                  | forcé à chaque fois  |
 *
 * "1er lancement" : l'application ne s'inscrit qu'une fois (fichier autostart-state.json
 * dans le profil). Si l'utilisateur désactive ensuite le démarrage, son choix est respecté.
 * (*) AppImage : si le fichier autostart existe encore, son chemin est mis à jour à chaque
 * lancement (le nom de l'AppImage change à chaque version) sans toucher aux autres réglages.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { app } = require('electron');

function readState(userDataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(userDataDir, 'autostart-state.json'), 'utf8'));
  } catch {
    return null;
  }
}

function writeState(userDataDir, mode) {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(
      path.join(userDataDir, 'autostart-state.json'),
      JSON.stringify({ registered: true, mode, ts: new Date().toISOString() }),
      'utf8'
    );
  } catch {
    // non bloquant
  }
}

// Échappement d'un argument pour la clé Exec d'un fichier .desktop
function quoteDesktopArg(arg) {
  if (!/[\s"'\\`$]/.test(arg)) return arg;
  return '"' + arg.replace(/(["`$\\])/g, '\\$1') + '"';
}

function linuxAutostartPath(fileName) {
  return path.join(os.homedir(), '.config', 'autostart', `${fileName}.desktop`);
}

function buildDesktopEntry(displayName, execArgs) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${displayName}`,
    `Comment=Démarrage automatique de ${displayName}`,
    `Exec=${execArgs.map(quoteDesktopArg).join(' ')}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    ''
  ].join('\n');
}

function configureAutoLaunch({ logger, userDataDir, appEnv, appName }) {
  const log = (m) => logger.log(`🚀 [Autostart] ${m}`);
  const isDevMode = !!process.defaultApp;

  try {
    // ---------------------------------------------------------------
    // Développement : forcé à chaque lancement, avec le même environnement
    // ---------------------------------------------------------------
    if (isDevMode) {
      const appPath = app.getAppPath();
      const envArg = `--app-env=${appEnv}`;

      if (process.platform === 'win32') {
        app.setLoginItemSettings({
          openAtLogin: true,
          name: `${appName}-source`,
          path: process.execPath,
          args: [appPath, envArg]
        });
      } else if (process.platform === 'darwin') {
        // SMAppService (macOS 13+) n'accepte pas d'arguments : LaunchAgent utilisateur
        const label = 'fr.celya.celyavox.source';
        const plistPath = path.join(os.homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
        const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(process.execPath)}</string>
    <string>${esc(appPath)}</string>
    <string>${esc(envArg)}</string>
  </array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`;
        fs.mkdirSync(path.dirname(plistPath), { recursive: true });
        fs.writeFileSync(plistPath, plist, 'utf8');
      } else {
        const file = linuxAutostartPath('celyavox-source');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, buildDesktopEntry(`${appName} (source)`, [
          process.execPath, appPath, '--no-sandbox', '--disable-gpu', '--ozone-platform=x11', envArg
        ]), 'utf8');
      }
      log(`mode développement : démarrage automatique forcé (${appPath}, ${envArg})`);
      return;
    }

    const state = readState(userDataDir);

    // ---------------------------------------------------------------
    // Windows
    // ---------------------------------------------------------------
    if (process.platform === 'win32') {
      const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;
      if (portableExe) {
        if (state && state.registered) {
          log('portable : déjà inscrit, choix de l\'utilisateur respecté');
          return;
        }
        // Le vrai .exe portable, pas le dossier temporaire d'extraction
        app.setLoginItemSettings({ openAtLogin: true, path: portableExe });
        writeState(userDataDir, 'win-portable');
        log(`portable : inscrit au démarrage (${portableExe})`);
        return;
      }

      // Installé (setup.exe / MSI) : l'installeur gère HKLM\...\Run pour tous les utilisateurs.
      // Retirer l'ancienne entrée HKCU des versions précédentes (sinon double lancement).
      if (app.getLoginItemSettings().openAtLogin) {
        app.setLoginItemSettings({ openAtLogin: false });
        log('ancienne entrée de démarrage utilisateur (HKCU) supprimée : géré par l\'installeur');
      } else {
        log('démarrage géré par l\'installeur (HKLM\\...\\Run)');
      }
      return;
    }

    // ---------------------------------------------------------------
    // macOS
    // ---------------------------------------------------------------
    if (process.platform === 'darwin') {
      if (state && state.registered) {
        log('déjà inscrit, choix de l\'utilisateur respecté');
        return;
      }
      app.setLoginItemSettings({ openAtLogin: true });
      writeState(userDataDir, 'mac');
      log('inscrit dans les éléments de connexion');
      return;
    }

    // ---------------------------------------------------------------
    // Linux
    // ---------------------------------------------------------------
    const appImage = process.env.APPIMAGE;
    if (!appImage) {
      log('paquet .deb : démarrage géré par /etc/xdg/autostart');
      return;
    }

    const file = linuxAutostartPath(appEnv === 'dev' ? 'celyavox-dev' : 'celyavox');
    const execLine = `Exec=${[appImage, '--no-sandbox', '--disable-dev-shm-usage', '--ozone-platform=x11'].map(quoteDesktopArg).join(' ')}`;
    if (fs.existsSync(file)) {
      // Mettre à jour le chemin de l'AppImage en conservant les réglages de l'utilisateur
      const content = fs.readFileSync(file, 'utf8');
      const updated = /^Exec=.*$/m.test(content) ? content.replace(/^Exec=.*$/m, execLine) : content;
      if (updated !== content) fs.writeFileSync(file, updated, 'utf8');
      log(`AppImage : fichier autostart à jour (${file})`);
    } else if (state && state.registered) {
      log('AppImage : fichier autostart supprimé par l\'utilisateur, choix respecté');
    } else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, buildDesktopEntry(appName, [appImage, '--no-sandbox', '--disable-dev-shm-usage', '--ozone-platform=x11']), 'utf8');
      log(`AppImage : inscrit au démarrage (${file})`);
    }
    writeState(userDataDir, 'appimage');
  } catch (err) {
    logger.error(`❌ [Autostart] ${err.message}`);
  }
}

module.exports = { configureAutoLaunch, buildDesktopEntry, quoteDesktopArg };
