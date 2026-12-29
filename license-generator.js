// license-generator.js
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const LICENSES_DIR = path.join(__dirname, 'licenses');
const PUBLIC_KEY_PATH = path.join(LICENSES_DIR, 'public.key');
const PRIVATE_KEY_PATH = path.join(LICENSES_DIR, 'private.key');
const LICENSES_JSON_PATH = path.join(LICENSES_DIR, 'licenses.json');

// ==========================================
// 1. GÉNÉRER LES CLÉS RSA (une seule fois)
// ==========================================
function generateKeys() {
  console.log('🔑 Génération des clés RSA...');
  
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: {
      type: 'spki',
      format: 'pem'
    },
    privateKeyEncoding: {
      type: 'pkcs8',
      format: 'pem'
    }
  });

  if (!fs.existsSync(LICENSES_DIR)) {
    fs.mkdirSync(LICENSES_DIR, { recursive: true });
  }

  fs.writeFileSync(PUBLIC_KEY_PATH, publicKey);
  fs.writeFileSync(PRIVATE_KEY_PATH, privateKey);
  
  console.log('✅ Clés générées:');
  console.log('   Public:  licenses/public.key');
  console.log('   Private: licenses/private.key');
  console.log('');
  console.log('⚠️  IMPORTANT: Gardez private.key SECRET !');
  console.log('');
  console.log('📋 COPIEZ cette clé publique dans installer.iss:');
  console.log('');
  console.log(formatPublicKeyForInnoSetup(publicKey));
}

// ==========================================
// FORMATER LA CLÉ POUR INNO SETUP
// ==========================================
function formatPublicKeyForInnoSetup(publicKey) {
  const lines = publicKey.trim().split('\n');
  let formatted = "const\n  PUBLIC_KEY_PEM = \n";
  
  lines.forEach((line, index) => {
    if (index === 0) {
      formatted += `  '${line}' + #13#10 +\n`;
    } else if (index === lines.length - 1) {
      formatted += `  '${line}';`;
    } else {
      formatted += `  '${line}' + #13#10 +\n`;
    }
  });
  
  return formatted;
}

// ==========================================
// 2. GÉNÉRER UNE CLÉ DE LICENCE
// ==========================================
function generateLicenseKey() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let key = 'GML';
  
  for (let i = 0; i < 4; i++) {
    key += '-';
    for (let j = 0; j < 4; j++) {
      key += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  
  return key;
}

// ==========================================
// 3. SIGNER UNE CLÉ DE LICENCE
// ==========================================
function signLicense(licenseCode) {
  if (!fs.existsSync(PRIVATE_KEY_PATH)) {
    throw new Error('❌ Clé privée introuvable. Exécutez d\'abord: node license-generator.js init');
  }

  const privateKey = fs.readFileSync(PRIVATE_KEY_PATH, 'utf8');
  
  const sign = crypto.createSign('SHA256');
  sign.update(licenseCode);
  sign.end();
  
  const signature = sign.sign(privateKey, 'base64');
  return signature;
}

// ==========================================
// 4. VÉRIFIER UNE LICENCE (TEST)
// ==========================================
function verifyLicense(licenseCode, signature) {
  if (!fs.existsSync(PUBLIC_KEY_PATH)) {
    throw new Error('❌ Clé publique introuvable');
  }

  const publicKey = fs.readFileSync(PUBLIC_KEY_PATH, 'utf8');
  
  const verify = crypto.createVerify('SHA256');
  verify.update(licenseCode);
  verify.end();
  
  return verify.verify(publicKey, signature, 'base64');
}

// ==========================================
// 5. GÉNÉRER DES LICENCES
// ==========================================
function generateLicenses(count = 10, customer = 'Client') {
  console.log(`📝 Génération de ${count} licence(s) pour: ${customer}`);
  console.log('');
  
  if (!fs.existsSync(PRIVATE_KEY_PATH)) {
    throw new Error('❌ Clés non trouvées. Exécutez d\'abord: node license-generator.js init');
  }

  let existingLicenses = [];
  if (fs.existsSync(LICENSES_JSON_PATH)) {
    existingLicenses = JSON.parse(fs.readFileSync(LICENSES_JSON_PATH, 'utf8'));
  }

  const newLicenses = [];

  for (let i = 0; i < count; i++) {
    const code = generateLicenseKey();
    const signature = signLicense(code);
    
    // Vérifier immédiatement
    const isValid = verifyLicense(code, signature);
    
    const license = {
      code,
      signature,
      customer,
      createdAt: new Date().toISOString(),
      activated: false,
      verified: isValid
    };
    
    newLicenses.push(license);
    existingLicenses.push(license);
    
    console.log(`${isValid ? '✅' : '❌'} ${code}`);
    console.log(`   Signature: ${signature.substring(0, 50)}...`);
    console.log('');
  }

  fs.writeFileSync(LICENSES_JSON_PATH, JSON.stringify(existingLicenses, null, 2));
  
  console.log('✅ Licences sauvegardées dans: licenses/licenses.json');
  console.log('');
  console.log('📋 LICENCES À DISTRIBUER:');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  newLicenses.forEach(l => {
    console.log(`CODE:      ${l.code}`);
    console.log(`SIGNATURE: ${l.signature}`);
    console.log(`CLIENT:    ${l.customer}`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  });
}

// ==========================================
// 6. AFFICHER LA CLÉ PUBLIQUE
// ==========================================
function showPublicKey() {
  if (!fs.existsSync(PUBLIC_KEY_PATH)) {
    console.log('❌ Clé publique introuvable. Exécutez d\'abord: node license-generator.js init');
    return;
  }
  
  const publicKey = fs.readFileSync(PUBLIC_KEY_PATH, 'utf8');
  
  console.log('');
  console.log('📋 CLÉ PUBLIQUE À COPIER DANS installer.iss:');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('');
  console.log(formatPublicKeyForInnoSetup(publicKey));
  console.log('');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('');
  console.log('📝 Remplacez la section PUBLIC_KEY_PEM dans installer.iss');
  console.log('   avec le code ci-dessus (lignes 58-66 environ)');
}

// ==========================================
// CLI
// ==========================================
const args = process.argv.slice(2);
const command = args[0];

console.log('');
console.log('🔐 Générateur de licences GML Chrono v2.0');
console.log('═══════════════════════════════════════════');
console.log('');

if (command === 'init') {
  generateKeys();
} else if (command === 'generate') {
  const count = parseInt(args[1]) || 10;
  const customer = args[2] || 'Client';
  generateLicenses(count, customer);
} else if (command === 'verify') {
  const code = args[1];
  const sig = args[2];
  
  if (!code || !sig) {
    console.log('Usage: node license-generator.js verify CODE SIGNATURE');
    process.exit(1);
  }
  
  try {
    const valid = verifyLicense(code, sig);
    console.log(valid ? '✅ Licence valide' : '❌ Licence invalide');
  } catch (err) {
    console.log('❌ Erreur:', err.message);
  }
} else if (command === 'show-key') {
  showPublicKey();
} else {
  console.log('Commandes:');
  console.log('  init                              Générer les clés RSA (une seule fois)');
  console.log('  generate [nombre] [client]        Générer des licences');
  console.log('  verify CODE SIGNATURE             Vérifier une licence');
  console.log('  show-key                          Afficher la clé publique');
  console.log('');
  console.log('Exemples:');
  console.log('  node license-generator.js init');
  console.log('  node license-generator.js show-key');
  console.log('  node license-generator.js generate 300 "Église"');
  console.log('  node license-generator.js verify GML-ABC1-DEF2-GHI3-JKL4 "base64sig..."');
  console.log('');
}