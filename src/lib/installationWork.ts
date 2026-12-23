export const installationWorkName = 'Монтаж/демонтаж';

const installationTimeWorks = [
  { id: 'installation-warehouse-loading', name: 'Склад/Загрузка(монтаж)' },
  { id: 'installation-unloading', name: 'Разгрузка(монтаж)' },
  { id: 'default-work-0', name: 'Монтаж' },
  { id: 'default-work-1', name: 'Демонтаж' },
  { id: 'dismantling-loading', name: 'Загрузка(демонтаж)' },
  { id: 'dismantling-warehouse-unloading', name: 'Разгрузка/склад(демонтаж)' },
];

const installationSupportWorks = [
  { id: 'installation-preparation', name: 'Сборы' },
  { id: 'installation-road', name: 'Дорога' },
];

export const installationSubworks = [...installationSupportWorks, ...installationTimeWorks];

export function isCombinedInstallationWork(name: string) {
  return /^монтаж\s*(?:[/\\и–—-]\s*)?демонтаж$/i.test(name.trim());
}

export function accountingWorkLabel(name: string) {
  return name.trim()
    .replace(/^склад\s*\/\s*/i, '')
    .replace(/\s*\/\s*склад(?=\s*\(|\s*$)/i, '')
    .replace(/\s*\(\s*(монтаж|демонтаж)\s*\)/gi, ' ($1)');
}

export function workNameKey(name: string) {
  return name.trim().toLowerCase().replace(/\s*([/()])\s*/g, '$1');
}


export function isInstallationBudgetWork(name: string) {
  return isCombinedInstallationWork(name) || installationTimeWorks.some(work => workNameKey(work.name) === workNameKey(name));
}

export function isInstallationGroupWork(name: string) {
  const key = workNameKey(name);
  return isInstallationBudgetWork(name) || ['загрузка', 'разгрузка'].includes(key) ||
    installationSupportWorks.some(work => workNameKey(work.name) === key);
}

export function usesHandlingRate(name: string) {
  return ['склад', 'сборы'].includes(workNameKey(name)) || /загрузка|разгрузка/i.test(name);
}

export function isHourlyClaimWork(name: string) {
  return !isCombinedInstallationWork(name) && (isInstallationBudgetWork(name) ||
    ['загрузка', 'разгрузка', 'сборы'].includes(workNameKey(name)) || /склад/i.test(name));
}
