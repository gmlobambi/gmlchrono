// debug-structure.js
// Script pour diagnostiquer la structure du projet
const fs = require('fs');
const path = require('path');

console.log('========================================');
console.log('  DIAGNOSTIC STRUCTURE PROJET');
console.log('========================================\n');

console.log('📂 Répertoire courant:', process.cwd());
console.log('📂 __dirname:', __dirname);
console.log('📂 Plateforme:', process.platform);
console.log('\n');

// Fonction pour vérifier si un fichier existe
function checkFile(filepath) {
  const exists = fs.existsSync(filepath);
  const status = exists ? '✅' : '❌';
  console.log(`${status} ${filepath}`);
  return exists;
}

// Fonction pour lister un dossier
function listDir(dirpath, prefix = '') {
  try {
    if (!fs.existsSync(dirpath)) {
      console.log(`${prefix}❌ Dossier inexistant: ${dirpath}`);
      return;
    }
    
    const items = fs.readdirSync(dirpath);
    items.forEach(item => {
      const fullPath = path.join(dirpath, item);
      const stat = fs.statSync(fullPath);
      const icon = stat.isDirectory() ? '📁' : '📄';
      console.log(`${prefix}${icon} ${item}`);
    });
  } catch (error) {
    console.log(`${prefix}❌ Erreur: ${error.message}`);
  }
}

console.log('🔍 VÉRIFICATION DES FICHIERS CLÉS:');
console.log('=====================================\n');

// Vérifier les fichiers principaux
console.log('📋 Fichiers de configuration:');
checkFile('package.json');
checkFile('forge.config.js');
console.log('');

// Vérifier la structure src
console.log('📋 Structure src/:');
checkFile('src/main.js');
checkFile('src/preload.js');
checkFile('src/index.html');
console.log('');

// Vérifier les fichiers de licence
console.log('📋 Fichiers de licence:');
const licenseFiles = [
  'src/license/validator.js',
  'src/license/license.html',
  'src/license/license-preload.js',
  'src/license/public.key',
  'license-generator.js'
];

licenseFiles.forEach(file => checkFile(file));
console.log('');

// Vérifier les icônes
console.log('📋 Icônes:');
const iconFiles = [
  'assets/icons/win/icon.ico',
  'assets/icons/mac/icon.icns',
  'assets/icons/png/256x256.png',
  'assets/gml.png'
];

iconFiles.forEach(file => checkFile(file));
console.log('');

// Lister le contenu des dossiers clés
console.log('📂 CONTENU DES DOSSIERS:');
console.log('=====================================\n');

console.log('📁 Racine du projet:');
listDir('./', '  ');
console.log('');

console.log('📁 src/:');
listDir('./src', '  ');
console.log('');

if (fs.existsSync('./src/license')) {
  console.log('📁 src/license/:');
  listDir('./src/license', '  ');
  console.log('');
}

if (fs.existsSync('./assets')) {
  console.log('📁 assets/:');
  listDir('./assets', '  ');
  console.log('');
}

if (fs.existsSync('./assets/icons')) {
  console.log('📁 assets/icons/:');
  listDir('./assets/icons', '  ');
  console.log('');
}

// Vérifier le contenu de package.json
console.log('📋 PACKAGE.JSON:');
console.log('=====================================\n');

try {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  console.log('  Nom:', pkg.name);
  console.log('  Version:', pkg.version);
  console.log('  Main:', pkg.main);
  console.log('');
} catch (error) {
  console.log('  ❌ Erreur lecture package.json:', error.message);
}

// Vérifier le contenu de main.js
console.log('📋 ANALYSE DE MAIN.JS:');
console.log('=====================================\n');

try {
  const mainPath = 'src/main.js';
  if (fs.existsSync(mainPath)) {
    const content = fs.readFileSync(mainPath, 'utf8');
    const lines = content.split('\n');
    
    console.log('  Taille:', content.length, 'caractères');
    console.log('  Lignes:', lines.length);
    console.log('');
    
    // Chercher les imports de licence
    const licenseImports = lines.filter(line => 
      line.includes('license') && (line.includes('require') || line.includes('import'))
    );
    
    if (licenseImports.length > 0) {
      console.log('  🔍 Imports de licence trouvés:');
      licenseImports.forEach(line => {
        console.log('    ', line.trim());
      });
    } else {
      console.log('  ⚠️  Aucun import de licence trouvé');
    }
  } else {
    console.log('  ❌ Fichier main.js non trouvé');
  }
} catch (error) {
  console.log('  ❌ Erreur lecture main.js:', error.message);
}

console.log('\n========================================');
console.log('  FIN DU DIAGNOSTIC');
console.log('========================================');