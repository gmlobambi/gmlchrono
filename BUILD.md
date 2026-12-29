# GML Chrono — Créer le setup (installateur Windows)

Le code de licence est demandé au premier lancement et vérifié **une fois en ligne**
(base Neon ; GitHub ne sert qu'aux mises à jour). Ensuite, l'app fonctionne hors ligne.

---

## 1. Prérequis (une seule fois)

1. **Node.js 22** installé (https://nodejs.org). Avec Node 26, `npm run package` s'arrête sans
   message d'erreur et ne produit pas l'application.
2. **Inno Setup 6** installé (https://jrsoftware.org/isdl.php) — c'est lui qui lit `installer.iss`.
3. Dans le dossier du projet, installer les dépendances :
   ```
   npm install
   ```

---

## 2. Construire l'application (packaging)

```
npm run package
```

Ce que ça fait automatiquement :
- `build-server` : regroupe `server.js` → `dist/index.js` (serveur télécommande).
- `electron-forge package` : compile `main` / `preload` / `renderer` (Vite) et empaquette l'app dans :
  ```
  out\GML Chrono-win32-x64\
  ```
  En incluant les ressources nécessaires (assets, dist, control/, projector.html).

> À faire **à chaque modification du code** avant de refaire le setup.

---

## 3. Générer le setup avec Inno Setup

**Option A — interface graphique :**
1. Ouvrir `installer.iss` avec **Inno Setup Compiler**.
2. Menu **Build → Compile** (ou Ctrl+F9).
3. Le setup est créé ici :
   ```
   out\installer\GMLChronoSetup_2.1.3.exe
   ```

**Option B — ligne de commande :**
```
"C:\Program Files (x86)\Inno Setup 6\ISCC.exe" installer.iss
```

---

## 4. Distribuer

Envoyez le fichier `out\installer\GMLChronoSetup_2.1.3.exe`.

---

## 5. Publier une mise à jour (GitHub)

L'application lit la dernière *release* du dépôt indiqué dans `package.json` (champ `repository`).
Le dépôt doit être **public**, sinon les postes installés ne peuvent pas la voir.

1. Changer la version (voir « Changer de version »), puis refaire les étapes 2 et 3.
2. Sur GitHub : **Releases → Draft a new release**.
3. Tag : `v` + la version, par exemple `v2.2.0`. Décrire les nouveautés.
4. Joindre `GMLChronoSetup_2.2.0.exe` **sans le renommer**, puis **Publish release**.

Les postes installés affichent alors un bandeau (au démarrage, puis toutes les 6 heures).
L'utilisateur clique sur **Télécharger**, puis sur **Installer**. On peut aussi vérifier à la main :
menu **Aide → Rechercher les mises à jour**.

> Ne **jamais** publier le dossier `licenses/` (il contient la clé privée) : `.gitignore` l'exclut.

---

## Gérer les licences

Ajouter des codes : compléter `licenses/licenses.json`, puis
`node --env-file=licenses/.env licenses/import-licenses.js`.

Dans la console Neon (**SQL Editor**), table `licenses` :

```sql
-- Voir les licences utilisées
select code, customer, activated_at from licenses where machine_id is not null;
-- Libérer un code (changement d'ordinateur)
update licenses set machine_id = null, activated_at = null where code = 'GML-....';
-- Bloquer un code (empêche toute nouvelle activation, pas un PC déjà activé)
update licenses set status = 'revoked' where code = 'GML-....';
```

---

## Version macOS

⚠️ **La version macOS doit être construite SUR un Mac** (ou via un CI cloud macOS).
On ne peut pas produire un `.app` macOS fiable depuis Windows (liens symboliques du
bundle, signature, etc.). Le code de l'app est déjà multiplateforme, il suffit de le
compiler sur un Mac.

**Sur un Mac :**
1. Installer Node.js, copier le projet, `npm install`.
2. Compiler :
   ```
   npm run make:mac
   ```
   Sortie : `out/make/zip/darwin/.../GML Chrono-darwin-….zip` (contient `GML Chrono.app`).
   Ce `.zip` (ou un `.dmg`) est l'équivalent Mac de l'installateur — **pas d'Inno Setup sur Mac**.
3. Pour un vrai `.dmg` : ajouter le maker `@electron-forge/maker-dmg` dans `forge.config.js`.
4. Première ouverture (app non signée) : **clic droit sur l'app → Ouvrir → Ouvrir**
   (contourne Gatekeeper). Pour supprimer l'avertissement : **signer + notariser** avec un
   compte Apple Developer (99 $/an).

**Sans posséder de Mac :** utiliser **GitHub Actions** avec un runner `macos-latest` pour
compiler la version Mac dans le cloud.

---

## Changer de version

Mettre à jour **les deux** endroits (ils doivent rester identiques) :
- `package.json` → `"version": "2.2.0"`
- `installer.iss` → `#define MyAppVersion "2.2.0"`

Puis refaire l'étape 2 puis 3.

> Ne **jamais** changer `#define MyAppId` (le GUID) : c'est lui qui permet à une nouvelle
> version de **remplacer** l'ancienne installation au lieu d'en créer une seconde.

---

## Comprendre `installer.iss` (repères rapides)

| Section | Rôle |
|---|---|
| `#define ...` (haut) | Nom, version, nom de l'exe (`gml-chrono.exe`), URL, GUID de l'app |
| `[Setup]` | Métadonnées, dossier d'install, icône, dossier/nom de sortie, droits admin, langue FR |
| `[Files]` | `Source: "out\GML Chrono-win32-x64\*"` → copie toute l'app empaquetée dans `{app}`. **Ce chemin doit correspondre à la sortie de `npm run package`.** |
| `[Icons]` | Raccourcis menu Démarrer + bureau |
| `[Run]` | Lance l'app à la fin de l'installation |
| `[Tasks]` | Case à cocher « icône sur le bureau » |
| `LicenseFile` | `LICENSE.txt` = accord de licence affiché pendant l'install |

**Point clé :** si vous renommez le produit ou l'exe dans `forge.config.js`
(`name`, `executableName`), il faut aussi mettre à jour `Source:` et `MyAppExeName`
dans `installer.iss`, sinon le setup ne trouvera pas les fichiers.

## Télécommande par Internet

- La page du téléphone est le dossier `control/`, publié par **GitHub Pages** :
  https://gmlobambi.github.io/gmlchrono/control/index.html
  (dépôt → **Settings → Pages** → *Deploy from a branch* → `main` / `/ (root)`).
- Chaque `git push` sur `main` la met à jour pour **toutes** les versions installées :
  `control/relay.js` doit donc rester compatible avec les anciennes versions de l'application.
- Les messages passent, chiffrés, par des relais MQTT publics gratuits (liste `BROKERS` dans
  `control/relay.js`), sans garantie de disponibilité.
- Le secret de chaque PC est dans `%APPDATA%\GML Chrono\internet-access.json`.
- Après une modification de `server.js` ou de `control/relay.js` : `npm run build-server`.
