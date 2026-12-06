/**
 * Hook electron-builder "msiProjectCreated" : modifie le projet WiX (project.wxs)
 * avant sa compilation en .msi.
 *
 * Ajoute le démarrage automatique pour tous les utilisateurs :
 *   HKLM\Software\Microsoft\Windows\CurrentVersion\Run\<productName> = "<dossier>\<productName>.exe"
 * Windows Installer supprime cette valeur à la désinstallation.
 */
const fs = require('fs');
const path = require('path');

// GUID fixes (un par édition) : Windows Installer suit le composant entre les versions
const COMPONENT_GUIDS = {
  'CelyaVox': '{6F1C2B7E-3D4A-4E8B-9C1F-2A7D5E9B0C11}',
  'CelyaVox-dev': '{6F1C2B7E-3D4A-4E8B-9C1F-2A7D5E9B0C12}',
};

function xmlAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

module.exports = async function msiProjectCreated(projectFile) {
  const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const productName = (packageJson.build && packageJson.build.productName) || packageJson.productName || packageJson.name;
  const guid = COMPONENT_GUIDS[productName] || COMPONENT_GUIDS['CelyaVox'];

  let wxs = fs.readFileSync(projectFile, 'utf8');
  const anchor = /<ComponentGroup Id="ProductComponents"[^>]*>/;
  if (!anchor.test(wxs)) {
    throw new Error('[msiProjectCreated] ComponentGroup "ProductComponents" introuvable dans project.wxs');
  }

  const component = `
      <Component Id="AutoStartAllUsers" Guid="${guid}">
        <RegistryValue Root="HKLM" Key="Software\\Microsoft\\Windows\\CurrentVersion\\Run" Name="${xmlAttr(productName)}" Type="string" Value="${xmlAttr(`"[APPLICATIONFOLDER]${productName}.exe"`)}" KeyPath="yes"/>
      </Component>`;

  wxs = wxs.replace(anchor, match => match + component);
  fs.writeFileSync(projectFile, wxs, 'utf8');
  console.log(`  • [msiProjectCreated] démarrage automatique (HKLM Run) ajouté au MSI pour ${productName}`);
};
