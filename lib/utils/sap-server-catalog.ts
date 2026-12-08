import type { SapServerSystem } from '@/types';
import type { SapServerTypeCode } from '@/lib/utils/payment-categories';

export type SapModuleCode = 'FICO' | 'MM' | 'ABAP';

export interface CanonicalSapSystemSpec {
  id: string;
  system_name: string;
  server_type: SapServerTypeCode;
  sap_module: SapModuleCode;
  sid: string;
  instance_number: string;
  server_host: string;
  sap_router?: string;
  default_client: string;
  description: string;
  status: 'Online' | 'Maintenance' | 'Offline';
  is_active: boolean;
}

export const REVISED_SAP_SERVER_CATALOG: readonly CanonicalSapSystemSpec[] = [
  // SAP S/4HANA (4 Systems)
  {
    id: 'd1000000-0000-4000-a000-000000000101',
    system_name: '41 FICO',
    server_type: 'SAP_S4HANA',
    sap_module: 'FICO',
    sid: 'S41',
    instance_number: '41',
    server_host: 's4h41.lab.next-generpsolutions.com',
    default_client: '800',
    description: 'SAP S/4HANA — 41 FICO practice server.',
    status: 'Online',
    is_active: true,
  },
  {
    id: 'd1000000-0000-4000-a000-000000000102',
    system_name: '42 FICO',
    server_type: 'SAP_S4HANA',
    sap_module: 'FICO',
    sid: 'S42',
    instance_number: '42',
    server_host: 's4h42.lab.next-generpsolutions.com',
    default_client: '800',
    description: 'SAP S/4HANA — 42 FICO practice server.',
    status: 'Online',
    is_active: true,
  },
  {
    id: 'd1000000-0000-4000-a000-000000000103',
    system_name: '6 FICO',
    server_type: 'SAP_S4HANA',
    sap_module: 'FICO',
    sid: 'S06',
    instance_number: '06',
    server_host: 's4h06.lab.next-generpsolutions.com',
    default_client: '800',
    description: 'SAP S/4HANA — 6 FICO practice server.',
    status: 'Online',
    is_active: true,
  },
  {
    id: 'd1000000-0000-4000-a000-000000000104',
    system_name: '08 MM',
    server_type: 'SAP_S4HANA',
    sap_module: 'MM',
    sid: 'S08',
    instance_number: '08',
    server_host: 's4h08.lab.next-generpsolutions.com',
    default_client: '800',
    description: 'SAP S/4HANA — 08 MM practice server.',
    status: 'Online',
    is_active: true,
  },
  // SAP ECC (8 Systems)
  {
    id: 'd1000000-0000-4000-a000-000000000105',
    system_name: '44 FICO',
    server_type: 'SAP_ECC',
    sap_module: 'FICO',
    sid: 'E44',
    instance_number: '44',
    server_host: 'ecc44.lab.next-generpsolutions.com',
    default_client: '100',
    description: 'SAP ECC — 44 FICO practice server.',
    status: 'Online',
    is_active: true,
  },
  {
    id: 'd1000000-0000-4000-a000-000000000106',
    system_name: '45 FICO',
    server_type: 'SAP_ECC',
    sap_module: 'FICO',
    sid: 'E45',
    instance_number: '45',
    server_host: 'ecc45.lab.next-generpsolutions.com',
    default_client: '100',
    description: 'SAP ECC — 45 FICO practice server.',
    status: 'Online',
    is_active: true,
  },
  {
    id: 'd1000000-0000-4000-a000-000000000107',
    system_name: '46 FICO',
    server_type: 'SAP_ECC',
    sap_module: 'FICO',
    sid: 'E46',
    instance_number: '46',
    server_host: 'ecc46.lab.next-generpsolutions.com',
    default_client: '100',
    description: 'SAP ECC — 46 FICO practice server.',
    status: 'Online',
    is_active: true,
  },
  {
    id: 'd1000000-0000-4000-a000-000000000108',
    system_name: '50 FICO',
    server_type: 'SAP_ECC',
    sap_module: 'FICO',
    sid: 'E50',
    instance_number: '50',
    server_host: 'ecc50.lab.next-generpsolutions.com',
    default_client: '100',
    description: 'SAP ECC — 50 FICO practice server.',
    status: 'Online',
    is_active: true,
  },
  {
    id: 'd1000000-0000-4000-a000-000000000109',
    system_name: '51 FICO',
    server_type: 'SAP_ECC',
    sap_module: 'FICO',
    sid: 'E51',
    instance_number: '51',
    server_host: 'ecc51.lab.next-generpsolutions.com',
    default_client: '100',
    description: 'SAP ECC — 51 FICO practice server.',
    status: 'Online',
    is_active: true,
  },
  {
    id: 'd1000000-0000-4000-a000-000000000110',
    system_name: '52 FICO',
    server_type: 'SAP_ECC',
    sap_module: 'FICO',
    sid: 'E52',
    instance_number: '52',
    server_host: 'ecc52.lab.next-generpsolutions.com',
    default_client: '100',
    description: 'SAP ECC — 52 FICO practice server.',
    status: 'Online',
    is_active: true,
  },
  {
    id: 'd1000000-0000-4000-a000-000000000111',
    system_name: '47 MM',
    server_type: 'SAP_ECC',
    sap_module: 'MM',
    sid: 'E47',
    instance_number: '47',
    server_host: 'ecc47.lab.next-generpsolutions.com',
    default_client: '100',
    description: 'SAP ECC — 47 MM practice server.',
    status: 'Online',
    is_active: true,
  },
  {
    id: 'd1000000-0000-4000-a000-000000000112',
    system_name: '48 ABAP',
    server_type: 'SAP_ECC',
    sap_module: 'ABAP',
    sid: 'E48',
    instance_number: '48',
    server_host: 'ecc48.lab.next-generpsolutions.com',
    default_client: '100',
    description: 'SAP ECC — 48 ABAP practice server.',
    status: 'Online',
    is_active: true,
  },
] as const;

export function detectSapModuleFromSystemName(systemName?: string | null): SapModuleCode | undefined {
  const normalized = String(systemName || '').trim().toUpperCase();
  if (!normalized) return undefined;
  if (/\bFICO\b/.test(normalized)) return 'FICO';
  if (/\bMM\b/.test(normalized)) return 'MM';
  if (/\bABAP\b/.test(normalized)) return 'ABAP';
  return undefined;
}

export function inferSapServerType(system: Partial<SapServerSystem>): SapServerTypeCode | undefined {
  if (system.server_type === 'SAP_ECC' || system.server_type === 'SAP_S4HANA') {
    return system.server_type;
  }
  const haystack = `${system.system_name || ''} ${system.sid || ''} ${system.description || ''}`.toUpperCase();
  if (haystack.includes('S/4') || haystack.includes('S4H') || /^S\d{2}$/.test((system.sid || '').trim().toUpperCase())) {
    return 'SAP_S4HANA';
  }
  if (haystack.includes('ECC') || haystack.includes('DEV') || /^E\d{2}$/.test((system.sid || '').trim().toUpperCase())) {
    return 'SAP_ECC';
  }
  const byCatalog = REVISED_SAP_SERVER_CATALOG.find(
    (item) => item.system_name === system.system_name || item.id === system.id
  );
  return byCatalog?.server_type;
}

export function getActiveSystemsByServerType(
  systems: SapServerSystem[],
  serverType?: SapServerTypeCode | string | null
): SapServerSystem[] {
  return (systems || []).filter((sys) => {
    if (sys.is_active === false || sys.status === 'Offline') return false;
    if (!serverType) return true;
    return inferSapServerType(sys) === serverType;
  });
}
