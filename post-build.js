// post-build.js - VERSION SIMPLIFIÉE SANS LICENCE
const fs = require('fs-extra');
const path = require('path');

console.log('\n📦 Post-build: Vérification des fichiers...\n');

async function verifyBuild() {
  try {
    const outDir = path.join(__dirname, 'out');
    
    if (!fs.existsSync(outDir)) {
      console.error('❌ Dossier out/ non trouvé');
      process.exit(1);
    }

    const dirs = fs.readdirSync(outDir);
    const appDir = dirs.find(d => d.includes('gml') || d.includes('GML'));
    
    if (!appDir) {
      console.error('❌ Dossier de l\'app non trouvé');
      process.exit(1);
    }

    const appPath = path.join(outDir, appDir);
    console.log('✅ App trouvée:', appPath);

    let resourcesPath;
    if (process.platform === 'darwin') {
      resourcesPath = path.join(appPath, 'GML Chrono.app', 'Contents', 'Resources');
    } else {
      resourcesPath = path.join(appPath, 'resources');
    }

    console.log('✅ Resources:', resourcesPath);

    const asarPath = path.join(resourcesPath, 'app.asar');

    // Vérifier extraResource
    console.log('\n🔍 Vérification extraResource...');
    
    const files = ['assets', 'server.js', 'projector.html', 'control'];
    
    let allOk = true;
    for (const file of files) {
      const exists = fs.existsSync(path.join(resourcesPath, file));
      console.log(`  ${exists ? '✅' : '❌'} ${file}`);
      if (!exists) allOk = false;
    }

    // Copier cloudflared.exe manuellement
    console.log('\n🌐 Copie de cloudflared.exe...');
    const cloudflaredSrc = path.join(__dirname, 'cloudflared.exe');
    const cloudflaredDest = path.join(resourcesPath, 'cloudflared.exe');

    if (fs.existsSync(cloudflaredSrc)) {
      await fs.copy(cloudflaredSrc, cloudflaredDest);
      console.log('  ✅ cloudflared.exe copié');
      
      // Vérifier la taille (doit être > 20MB)
      const stats = fs.statSync(cloudflaredDest);
      console.log(`     Taille: ${(stats.size / 1024 / 1024).toFixed(2)} MB`);
      
      if (stats.size < 1000000) {
        console.error('  ❌ Fichier trop petit, probablement corrompu');
        allOk = false;
      }
    } else {
      console.error('  ❌ cloudflared.exe source non trouvé:', cloudflaredSrc);
      console.error('     Téléchargez-le depuis: https://github.com/cloudflare/cloudflared/releases/latest');
      allOk = false;
    }





    // Vérifier asar
    if (fs.existsSync(asarPath)) {
      console.log('\n✅ app.asar trouvé');
      
      // Lister contenu
      try {
        const { execSync } = require('child_process');
        const content = execSync(`npx asar list "${asarPath}"`, { encoding: 'utf8' });
        
        console.log('\n📋 Premiers fichiers de l\'asar:');
        content.split('\n').slice(0, 30).forEach(line => {
          console.log('  -', line);
        });
        
      } catch (e) {
        console.warn('⚠️  Erreur lecture asar');
      }
    } else {
      console.error('❌ app.asar manquant');
      allOk = false;
    }

    // Copier icône
    if (process.platform === 'win32') {
      const iconSrc = path.join(__dirname, 'assets', 'icons', 'win', 'icon.ico');
      const iconDest = path.join(appPath, 'icon.ico');
      if (fs.existsSync(iconSrc)) {
        await fs.copy(iconSrc, iconDest);
        console.log('\n✅ Icône copiée');
      }
    }

    if (allOk) {
      console.log('\n✅ Build OK!\n');
    } else {
      console.error('\n⚠️  Build avec avertissements\n');
      // Ne pas exit(1) pour voir ce qui se passe
    }

  } catch (error) {
    console.error('\n❌ Erreur:', error.message);
  }
}

verifyBuild();