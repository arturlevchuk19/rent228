export const installationWorkName = 'Монтаж/демонтаж';

export const installationSubworks = [
  { id: 'installation-warehouse-loading', name: 'Склад/Загрузка(монтаж)' },
  { id: 'installation-unloading', name: 'Разгрузка(монтаж)' },
  { id: 'default-work-0', name: 'Монтаж' },
  { id: 'default-work-1', name: 'Демонтаж' },
  { id: 'dismantling-loading', name: 'Загрузка(демонтаж)' },
  { id: 'dismantling-warehouse-unloading', name: 'Разгрузка/склад(демонтаж)' },
];

export function isCombinedInstallationWork(name: string) {
  return /^монтаж\s*(?:[/\\и–—-]\s*)?демонтаж$/i.test(name.trim());
}

export function workNameKey(name: string) {
  return name.trim().toLowerCase().replace(/\s*([/()])\s*/g, '$1');
}

export function installationSubworkIndex(name: string) {
  const key = workNameKey(name);
  return installationSubworks.findIndex(work => workNameKey(work.name) === key);
}

export function isInstallationBudgetWork(name: string) {
  return isCombinedInstallationWork(name) || installationSubworkIndex(name) >= 0;
}

export function isInstallationGroupWork(name: string) {
  return isInstallationBudgetWork(name) || ['загрузка', 'разгрузка'].includes(workNameKey(name));
}

export function usesHandlingRate(name: string) {
  return workNameKey(name) === 'склад' || /загрузка|разгрузка/i.test(name);
}

export function isHourlyClaimWork(name: string) {
  return !isCombinedInstallationWork(name) && (isInstallationGroupWork(name) || /склад/i.test(name));
}
