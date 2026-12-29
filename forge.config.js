// forge.config.js
const path = require('path');

module.exports = {
  packagerConfig: {
    name: 'GML Chrono',
    executableName: 'gml-chrono',
    asar: true,
    icon: path.join(__dirname, 'assets', 'icons', 'win', 'icon'),
    appBundleId: 'com.gml.chrono',
    appCategoryType: 'public.app-category.productivity',
    win32metadata: {
      CompanyName: 'Gamalliel Mpourou Obambi',
      FileDescription: 'GML Chrono - Gestion de chronomètre et décompte',
      OriginalFilename: 'gml-chrono.exe',
      ProductName: 'GML Chrono',
      InternalName: 'GML Chrono'
    },
    // 🎯 AJOUT CRITIQUE : Copier ces fichiers HORS de l'asar
    extraResource: [
      'assets',
      'server.js',      // Garder pour le dev si besoin
      'dist',           // Le serveur bundlé
      'projector.html',
      'control',
      'cloudflared.exe'

    ],
    // IMPORTANT: Ne pas ignorer .vite car c'est là que sont les fichiers compilés !
    ignore: [
      /^\/node_modules($|\/)/,
      /^\/licenses($|\/)/,
      /^\/src\/license\/neon\.json$/,
      /^\/src\/license\/validator\.js$/, // ancien contrôle hors ligne, remplacé
      /^\/\.claude($|\/)/,
      /^\/\.git($|\/)/,
      /license-generator\.js$/,
      /copy-assets\.js$/,
      /debug-structure\.js$/,
      /setup-license\.bat$/,
      /validate-license\.js$/,
      /^\/out($|\/)/,
      /^\/cloudflared\.exe$/, // déjà copié par extraResource
      
      /\.ts$/,
      /\.md$/,
      /^\/\.gitignore$/,
      /^\/\.eslintrc/,
      /^\/vite.*\.config\./
    ]
  },
  rebuildConfig: {},
  makers: [
    {
      name: '@electron-forge/maker-squirrel',
      config: {
        name: 'gml_chrono',
        authors: 'Gamalliel Mpourou Obambi',
        exe: 'gml-chrono.exe',
        description: 'Application de gestion de chronomètre et décompte pour cultes',
        setupIcon: path.join(__dirname, 'assets', 'icons', 'win', 'icon.ico'),
        noMsi: true
      }
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin', 'linux', 'win32']
    }
  ],
  plugins: [
    {
      name: '@electron-forge/plugin-auto-unpack-natives',
      config: {}
    },
    {
      name: '@electron-forge/plugin-vite',
      config: {
        build: [
          {
            entry: 'src/main.js',
            config: 'vite.main.config.mjs'
          },
          {
            entry: 'src/preload.js',
            config: 'vite.preload.config.mjs'
          }
        ],
        renderer: [
          {
            name: 'main_window',
            config: 'vite.renderer.config.mjs'
          }
        ]
      }
    }
  ],
  publishers: []
};