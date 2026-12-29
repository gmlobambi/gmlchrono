// test-license.js
// Script pour tester EXACTEMENT la même vérification que l'installateur

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const PUBLIC_KEY_PATH = path.join(__dirname, 'licenses', 'public.key');

// ==========================================
// TESTER LA VÉRIFICATION POWERSHELL
// ==========================================
function testPowerShellVerification(licenseCode, signature) {
  console.log('🧪 TEST DE VÉRIFICATION POWERSHELL');
  console.log('═══════════════════════════════════════════');
  console.log('');
  console.log('Code:', licenseCode);
  console.log('Signature (50 premiers):', signature.substring(0, 50) + '...');
  console.log('Longueur signature:', signature.length);
  console.log('');

  if (!fs.existsSync(PUBLIC_KEY_PATH)) {
    console.error('❌ Clé publique introuvable');
    return false;
  }

  const publicKey = fs.readFileSync(PUBLIC_KEY_PATH, 'utf8');
  const tempDir = path.join(__dirname, 'temp_test');
  
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }

  const publicKeyFile = path.join(tempDir, 'public.key');
  const scriptFile = path.join(tempDir, 'verify.ps1');
  const logFile = path.join(tempDir, 'log.txt');

  // Sauvegarder la clé publique
  fs.writeFileSync(publicKeyFile, publicKey);

  // Script PowerShell IDENTIQUE à celui de l'installateur
  const psScript = `
$ErrorActionPreference = "Stop"
$logFile = "${logFile.replace(/\\/g, '\\\\')}"

function Write-Log($msg) { 
  Add-Content -Path $logFile -Value $msg
  Write-Host $msg
}

try {
  Write-Log "=== DÉBUT VÉRIFICATION POWERSHELL ==="
  
  $publicKeyPem = Get-Content "${publicKeyFile.replace(/\\/g, '\\\\')}" -Raw
  Write-Log "Clé publique chargée: $($publicKeyPem.Length) caractères"
  
  $rsa = [System.Security.Cryptography.RSA]::Create()
  Write-Log "Objet RSA créé"
  
  $rsa.ImportFromPem($publicKeyPem)
  Write-Log "Clé importée avec succès"
  
  $licenseCode = "${licenseCode}"
  Write-Log "Code licence: $licenseCode"
  
  $data = [System.Text.Encoding]::UTF8.GetBytes($licenseCode)
  Write-Log "Data encodée: $($data.Length) bytes"
  
  $signatureBase64 = "${signature}"
  Write-Log "Signature Base64: $($signatureBase64.Length) caractères"
  
  $signature = [Convert]::FromBase64String($signatureBase64)
  Write-Log "Signature décodée: $($signature.Length) bytes"
  
  $valid = $rsa.VerifyData($data, $signature, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
  Write-Log "Résultat vérification: $valid"
  
  if ($valid) {
    Write-Log "✅ LICENCE VALIDE"
    exit 0
  } else {
    Write-Log "❌ LICENCE INVALIDE"
    exit 1
  }
} catch {
  Write-Log "❌ ERREUR: $($_.Exception.Message)"
  Write-Log "Stack: $($_.ScriptStackTrace)"
  exit 2
}
`;

  fs.writeFileSync(scriptFile, psScript);

  console.log('📝 Exécution du script PowerShell...');
  console.log('');

  try {
    execSync(`powershell.exe -ExecutionPolicy Bypass -NoProfile -File "${scriptFile}"`, {
      stdio: 'inherit',
      encoding: 'utf8'
    });
    
    console.log('');
    console.log('✅ VÉRIFICATION RÉUSSIE !');
    console.log('');
    
    // Lire le log
    if (fs.existsSync(logFile)) {
      const log = fs.readFileSync(logFile, 'utf8');
      console.log('📋 LOGS DÉTAILLÉS:');
      console.log('─────────────────────────────────────────');
      console.log(log);
    }
    
    return true;
  } catch (error) {
    console.log('');
    console.log('❌ VÉRIFICATION ÉCHOUÉE !');
    console.log('Code de sortie:', error.status);
    console.log('');
    
    // Lire le log
    if (fs.existsSync(logFile)) {
      const log = fs.readFileSync(logFile, 'utf8');
      console.log('📋 LOGS DÉTAILLÉS:');
      console.log('─────────────────────────────────────────');
      console.log(log);
    }
    
    return false;
  }
}

// ==========================================
// TESTER AVEC NODE.JS (crypto)
// ==========================================
function testNodeVerification(licenseCode, signature) {
  const crypto = require('crypto');
  
  console.log('');
  console.log('🧪 TEST DE VÉRIFICATION NODE.JS');
  console.log('═══════════════════════════════════════════');
  console.log('');

  const publicKey = fs.readFileSync(PUBLIC_KEY_PATH, 'utf8');
  
  try {
    const verify = crypto.createVerify('SHA256');
    verify.update(licenseCode);
    verify.end();
    
    const isValid = verify.verify(publicKey, signature, 'base64');
    
    if (isValid) {
      console.log('✅ LICENCE VALIDE (Node.js)');
    } else {
      console.log('❌ LICENCE INVALIDE (Node.js)');
    }
    
    return isValid;
  } catch (error) {
    console.log('❌ ERREUR:', error.message);
    return false;
  }
}

// ==========================================
// ANALYSER LA SIGNATURE
// ==========================================
function analyzeSignature(signature) {
  console.log('');
  console.log('🔍 ANALYSE DE LA SIGNATURE');
  console.log('═══════════════════════════════════════════');
  console.log('');
  
  console.log('Longueur:', signature.length);
  console.log('Premier caractère (code):', signature.charCodeAt(0));
  console.log('Dernier caractère (code):', signature.charCodeAt(signature.length - 1));
  
  // Vérifier les espaces
  if (signature.trim() !== signature) {
    console.log('⚠️  ATTENTION: Espaces en début ou fin détectés !');
  }
  
  // Vérifier si c'est du Base64 valide
  const base64Regex = /^[A-Za-z0-9+/]*={0,2}$/;
  if (base64Regex.test(signature)) {
    console.log('✅ Format Base64 valide');
  } else {
    console.log('❌ Format Base64 INVALIDE - Caractères interdits détectés');
    
    // Trouver les caractères invalides
    for (let i = 0; i < signature.length; i++) {
      const char = signature[i];
      if (!/[A-Za-z0-9+/=]/.test(char)) {
        console.log(`   Position ${i}: '${char}' (code: ${char.charCodeAt(0)})`);
      }
    }
  }
  
  // Tester le décodage
  try {
    const decoded = Buffer.from(signature, 'base64');
    console.log('✅ Décodage Base64 réussi');
    console.log('Taille décodée:', decoded.length, 'bytes');
  } catch (error) {
    console.log('❌ Erreur de décodage Base64:', error.message);
  }
}

// ==========================================
// CLI
// ==========================================
const args = process.argv.slice(2);

if (args.length < 2) {
  console.log('');
  console.log('🧪 Script de test de licence GML Chrono');
  console.log('═══════════════════════════════════════════');
  console.log('');
  console.log('Usage:');
  console.log('  node test-license.js CODE SIGNATURE');
  console.log('');
  console.log('Exemple:');
  console.log('  node test-license.js GML-A2B3-C4D5-E6F7-G8H9 "VGVzdFNpZ25hdHVyZQ=="');
  console.log('');
  console.log('Ce script teste EXACTEMENT la même vérification que l\'installateur Windows');
  console.log('');
  process.exit(1);
}

const licenseCode = args[0].toUpperCase().trim();
const signature = args[1].trim();

console.log('');
console.log('═══════════════════════════════════════════');
console.log('    TEST DE LICENCE GML CHRONO');
console.log('═══════════════════════════════════════════');
console.log('');

// 1. Analyser la signature
analyzeSignature(signature);

// 2. Test Node.js
const nodeValid = testNodeVerification(licenseCode, signature);

// 3. Test PowerShell (comme l'installateur)
console.log('');
const psValid = testPowerShellVerification(licenseCode, signature);

// Résumé
console.log('');
console.log('═══════════════════════════════════════════');
console.log('📊 RÉSUMÉ DES TESTS');
console.log('═══════════════════════════════════════════');
console.log('');
console.log('Test Node.js (crypto):', nodeValid ? '✅ VALIDE' : '❌ INVALIDE');
console.log('Test PowerShell (installateur):', psValid ? '✅ VALIDE' : '❌ INVALIDE');
console.log('');

if (nodeValid && psValid) {
  console.log('🎉 PARFAIT ! Cette licence fonctionnera dans l\'installateur');
} else if (nodeValid && !psValid) {
  console.log('⚠️  PROBLÈME: La licence est valide en Node.js mais pas en PowerShell');
  console.log('   Cela peut indiquer un problème d\'encodage ou de version PowerShell');
} else {
  console.log('❌ La licence est invalide');
}

console.log('');