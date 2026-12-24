/**
 * The ticks the Owner can give a person (DEC-707): 28 areas and 116 actions,
 * as approved in the mockup. This is the only copy: the page is sent it, the
 * server checks against it, and the history uses its keys.
 *
 * A key is `area.action` and is stored, so it is never renamed or reused.
 * Owner-only things (accounts, permissions, the activity log, backups, and
 * company, PDF and system settings) are not here, so they cannot be ticked.
 * An area added later starts unticked for everyone.
 */

const ACTION_LABELS = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  complete: 'Complete',
  reopen: 'Reopen',
  confirm: 'Confirm',
  correct: 'Correct',
  cancel: 'Cancel',
  reactivate: 'Reactivate',
  print: 'Print',
  see_prices: 'See prices',
  change_prices: 'Change prices',
  record_fill: 'Record fill',
  record_delivery: 'Record delivery',
  record_tank_reading: 'Record tank reading',
  export: 'Export',
  record: 'Record',
  deactivate: 'Deactivate',
  merge: 'Merge',
  see_balances: 'See balances',
  manage: 'Manage',
  calculate: 'Calculate',
  record_site_entries: 'Record site entries',
  create_draft: 'Create draft',
  issue: 'Issue',
} as const;

type Action = keyof typeof ACTION_LABELS;

const AREAS: ReadonlyArray<readonly [id: string, label: string, actions: string]> = [
  ['projects', 'Projects', 'view create edit complete reopen'],
  ['company_loads', 'Company loads', 'view create confirm correct cancel print see_prices change_prices'],
  ['supplier_loads', 'Supplier loads', 'view create correct cancel reactivate print see_prices change_prices'],
  ['fuel', 'Fuel', 'view record_fill record_delivery record_tank_reading correct cancel see_prices change_prices'],
  ['daily_reports', 'Daily reports', 'view create edit export see_prices'],
  ['business_reports', 'Business reports', 'view export see_prices'],
  ['financials', 'Financials', 'view export see_prices'],
  ['payments', 'Payments', 'view record cancel'],
  ['customers', 'Customers', 'view create edit deactivate merge see_balances'],
  ['suppliers', 'Suppliers', 'view create edit deactivate merge see_balances'],
  ['workers', 'Workers and drivers', 'view create edit deactivate'],
  ['equipment', 'Trucks and machines', 'view create edit deactivate'],
  ['items', 'Items catalog', 'view create edit deactivate'],
  ['units', 'Units', 'view manage'],
  ['waste', 'Waste dumps', 'view record cancel'],
  ['walls', 'Walls', 'view record edit'],
  ['pavement', 'Pavement', 'view calculate export'],
  ['schedule', 'Schedule', 'view manage'],
  ['bitumen_batches', 'Bitumen batches', 'view record correct cancel see_prices'],
  ['stock_batches', 'Stock batches', 'view record correct cancel see_prices'],
  ['quantity_targets', 'Quantity Targets', 'view create edit record_site_entries export'],
  ['invoices', 'Invoices and bills', 'view create_draft issue cancel print see_prices'],
  ['signers', 'Signers', 'view manage'],
  ['load_number_series', 'Load number series', 'view manage'],
  ['attendance', 'Attendance', 'view record correct export'],
  ['directory_groups', 'Directory groups', 'view manage'],
  ['company_setups', 'Company setups', 'view manage'],
  ['company_daily_report', 'Company daily report', 'view export see_prices'],
];

export interface PermissionArea {
  id: string;
  label: string;
  actions: Array<{ key: string; label: string }>;
}

export const PERMISSION_AREAS: readonly PermissionArea[] = AREAS.map(([id, label, actions]) => ({
  id,
  label,
  actions: actions.split(' ').map((action) => ({ key: `${id}.${action}`, label: ACTION_LABELS[action as Action] })),
}));

/** Every key, in catalogue order. */
export const PERMISSION_KEYS: readonly string[] = PERMISSION_AREAS.flatMap((area) => area.actions.map((action) => action.key));
