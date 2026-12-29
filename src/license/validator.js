// src/license/validator.js
// Version compatible avec Vite/Electron Forge

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// IMPORTANT: Cette clé sera remplacée après génération
// Pour l'instant, système en mode développement
const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAktcDVRwv0Ugc9L49VVLq
b3/MDcdoIy36rEwSINIu+vVvhhID1UrHCmIwe9rvqI0hm5IPwXEfl4Ct3ylXKA86
8EAXSuX7vAOKpkXbKVWgP7E36cZxXUCkGzxEyD4gOfYnpK5vHDfcC0BGUiYeMORR
MKoQt+E8mHMXYwP04AN+tJuDE+o++RCxscaRWIqg+tWbJ6m8NoJfAehmm27CJcWn
VLREA1IbrXSE8xGMOx1bgOk2vgvTFjf+rTVjB/Q2XMc7tNyEjR19x3yZWRwk2WVJ
H+8bYV45gU3+v+JMcG+m5kvEYGKU5e4F/fx18IteglryJT7tIhCLDb6qdJY+ph57
aQIDAQAB
-----END PUBLIC KEY-----`;

class LicenseValidator {
  constructor() {
    this.licensePath = null;
    this.initialized = false;
    
    // Initialisation différée pour éviter les erreurs au chargement
    this.init();
  }

  init() {
    try {
      // Essayer d'obtenir le chemin via Electron
      const { app } = require('electron');
      this.licensePath = path.join(app.getPath('userData'), 'license.json');
      this.initialized = true;
      console.log('✅ Validator initialisé:', this.licensePath);
    } catch (error) {
      // Fallback si Electron n'est pas disponible
      console.warn('⚠️  Electron non disponible, mode fallback');
      const userDataPath = process.env.APPDATA || 
                          (process.platform === 'darwin' 
                            ? path.join(process.env.HOME, 'Library', 'Application Support')
                            : path.join(process.env.HOME, '.config'));
      this.licensePath = path.join(userDataPath, 'gmlchrono', 'license.json');
      this.initialized = true;
      console.log('✅ Validator initialisé (fallback):', this.licensePath);
    }
  }

  /**
   * Vérifie si le format de la licence est correct
   */
  isValidFormat(licenseCode) {
    if (!licenseCode || typeof licenseCode !== 'string') {
      return false;
    }
    
    // Format: GML-XXXX-XXXX-XXXX-XXXX
    const regex = /^GML-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/;
    return regex.test(licenseCode);
  }

  /**
   * Vérifie la signature cryptographique de la licence
   */
  verifySignature(licenseCode, signature) {
    // Si pas de clé publique configurée, mode développement
    if (!PUBLIC_KEY) {
      console.warn('⚠️  Mode développement: validation de signature désactivée');
      return true;
    }

    try {
      const verify = crypto.createVerify('RSA-SHA256');
      verify.update(licenseCode);
      verify.end();
      
      const isValid = verify.verify(PUBLIC_KEY, signature, 'base64');
      console.log(isValid ? '✅ Signature valide' : '❌ Signature invalide');
      return isValid;
    } catch (error) {
      console.error('❌ Erreur vérification signature:', error.message);
      return false;
    }
  }

  /**
   * Vérifie si une licence est valide
   */
  validateLicense(licenseCode, signature) {
    console.log('🔍 Validation licence:', licenseCode);
    
    // 1. Vérifier le format
    if (!this.isValidFormat(licenseCode)) {
      console.log('❌ Format invalide');
      return {
        valid: false,
        error: 'FORMAT_INVALIDE',
        message: 'Le format de la licence est incorrect. Format attendu: GML-XXXX-XXXX-XXXX-XXXX'
      };
    }

    // 2. Vérifier la signature
    if (!this.verifySignature(licenseCode, signature)) {
      console.log('❌ Signature invalide');
      return {
        valid: false,
        error: 'SIGNATURE_INVALIDE',
        message: 'La signature de la licence est invalide'
      };
    }

    console.log('✅ Licence valide');
    return {
      valid: true,
      message: 'Licence valide'
    };
  }

  /**
   * Sauvegarde la licence activée
   */
  saveLicense(licenseCode, signature) {
    if (!this.initialized) {
      console.error('❌ Validator non initialisé');
      return {
        success: false,
        error: 'Validator non initialisé'
      };
    }

    try {
      // Créer le dossier parent si nécessaire
      const dir = path.dirname(this.licensePath);
      if (!fs.existsSync(dir)) {
        console.log('📁 Création du dossier:', dir);
        fs.mkdirSync(dir, { recursive: true });
      }

      const licenseData = {
        code: licenseCode,
        signature: signature,
        activatedAt: new Date().toISOString(),
        machineId: this.getMachineId(),
        version: '2.1.0',
        platform: process.platform
      };

      fs.writeFileSync(
        this.licensePath,
        JSON.stringify(licenseData, null, 2),
        'utf8'
      );

      console.log('✅ Licence sauvegardée:', this.licensePath);
      return { success: true, path: this.licensePath };
    } catch (error) {
      console.error('❌ Erreur sauvegarde licence:', error.message);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Charge la licence sauvegardée
   */
  loadLicense() {
    if (!this.initialized) {
      console.warn('⚠️  Validator non initialisé');
      return null;
    }

    try {
      if (!fs.existsSync(this.licensePath)) {
        console.log('ℹ️  Aucun fichier de licence trouvé');
        return null;
      }

      const data = fs.readFileSync(this.licensePath, 'utf8');
      const license = JSON.parse(data);
      console.log('✅ Licence chargée:', license.code);
      return license;
    } catch (error) {
      console.error('❌ Erreur chargement licence:', error.message);
      return null;
    }
  }

  /**
   * Vérifie si l'application est activée
   */
  isActivated() {
    console.log('🔍 Vérification activation...');
    
    if (!this.initialized) {
      console.warn('⚠️  Validator non initialisé - accès refusé (une licence est requise)');
      return false; // Sécurité : pas de licence vérifiable ⇒ pas d'accès
    }

    const license = this.loadLicense();
    
    if (!license) {
      console.log('❌ Aucune licence trouvée');
      return false;
    }

    // Vérifier que la licence est toujours valide
    const validation = this.validateLicense(license.code, license.signature);
    
    if (!validation.valid) {
      console.log('❌ Licence invalide:', validation.message);
      return false;
    }

    console.log('✅ Application activée');
    return true;
  }

  /**
   * Obtient un identifiant unique de la machine
   */
  getMachineId() {
    try {
      const os = require('os');
      const networkInterfaces = os.networkInterfaces();
      
      // Utiliser l'adresse MAC comme identifiant
      for (const name in networkInterfaces) {
        const nets = networkInterfaces[name];
        if (!nets) continue;
        
        for (const net of nets) {
          if (net.mac && net.mac !== '00:00:00:00:00:00') {
            const hash = crypto
              .createHash('sha256')
              .update(net.mac)
              .digest('hex')
              .substring(0, 32);
            console.log('🔑 Machine ID généré:', hash.substring(0, 8) + '...');
            return hash;
          }
        }
      }
      
      // Fallback: utiliser le hostname
      const hostname = os.hostname();
      const hash = crypto
        .createHash('sha256')
        .update(hostname)
        .digest('hex')
        .substring(0, 32);
      console.log('🔑 Machine ID (hostname):', hash.substring(0, 8) + '...');
      return hash;
    } catch (error) {
      console.error('❌ Erreur génération machine ID:', error.message);
      // Fallback final
      return 'dev-machine-' + Date.now();
    }
  }

  /**
   * Désactive la licence
   */
  deactivate() {
    if (!this.initialized) {
      return {
        success: false,
        error: 'Validator non initialisé'
      };
    }

    try {
      if (fs.existsSync(this.licensePath)) {
        fs.unlinkSync(this.licensePath);
        console.log('✅ Licence désactivée');
      } else {
        console.log('ℹ️  Aucune licence à désactiver');
      }
      return { success: true };
    } catch (error) {
      console.error('❌ Erreur désactivation:', error.message);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Obtient les informations de la licence
   */
  getLicenseInfo() {
    const license = this.loadLicense();
    if (!license) {
      return null;
    }

    return {
      code: license.code,
      activatedAt: license.activatedAt,
      machineId: license.machineId,
      version: license.version,
      platform: license.platform
    };
  }
}

// Export d'une instance singleton
const validator = new LicenseValidator();

// Export compatible CommonJS et ES modules
module.exports = validator;
module.exports.LicenseValidator = LicenseValidator;
module.exports.default = validator;