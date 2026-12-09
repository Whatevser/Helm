export type SemanticTone = 'neutral' | 'success' | 'warning' | 'error';

export type PluginRenderMode = 'native' | 'webview';

export interface SemanticButton {
  id: string;
  label: string;
  variant: 'primary' | 'secondary' | 'danger';
  active?: boolean;
  disabled?: boolean;
}

export interface SemanticTab {
  id: string;
  label: string;
  active: boolean;
  disabled?: boolean;
}

export interface SemanticAlert {
  id: string;
  severity: SemanticTone;
  text: string;
  dismissId?: string;
}

export interface SemanticSelectOption {
  value: string;
  label: string;
}

export interface SemanticField {
  id: string;
  kind: 'text' | 'password' | 'number' | 'search' | 'textarea' | 'select' | 'toggle';
  label?: string;
  placeholder?: string;
  hint?: string;
  value?: string;
  checked?: boolean;
  options?: SemanticSelectOption[];
  disabled?: boolean;
}

export interface SemanticToggle {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
}

export interface SemanticFilterGroup {
  id: string;
  items: SemanticButton[];
}

export interface SemanticTableRow {
  id: string;
  title: string;
  subtitle?: string;
  status?: string;
  statusTone?: SemanticTone;
  fields: Array<{ label: string; value: string }>;
  toggles: SemanticToggle[];
  actions: SemanticButton[];
  rowClickId?: string;
}

export interface SemanticTableSection {
  type: 'table';
  id: string;
  rows: SemanticTableRow[];
  emptyText?: string;
}

export interface SemanticMetricsSection {
  type: 'metrics';
  id: string;
  items: Array<{
    id: string;
    label: string;
    value: string;
    detail?: string;
    tone?: SemanticTone;
  }>;
}

export interface SemanticCardSection {
  type: 'card';
  id: string;
  title: string;
  lines: string[];
  actions: SemanticButton[];
}

export interface SemanticFormSection {
  type: 'form';
  id: string;
  title?: string;
  fields: SemanticField[];
  actions: SemanticButton[];
}

export interface SemanticLogSection {
  type: 'log';
  id: string;
  text: string;
}

export interface SemanticProgressSection {
  type: 'progress';
  id: string;
  value: number;
  label?: string;
}

export type SemanticSection =
  | SemanticTableSection
  | SemanticMetricsSection
  | SemanticCardSection
  | SemanticFormSection
  | SemanticLogSection
  | SemanticProgressSection;

export interface SemanticModal {
  id: string;
  title: string;
  closeId?: string;
  paragraphs: string[];
  fields: SemanticField[];
  tables: SemanticTableSection[];
  logs: string[];
  actions: SemanticButton[];
}

export interface SemanticMenu {
  id: string;
  items: SemanticButton[];
}

export interface SemanticPluginSnapshot {
  title: string;
  statusText?: string;
  statusTone?: SemanticTone;
  loading: boolean;
  tabs: SemanticTab[];
  alerts: SemanticAlert[];
  toolbar: {
    searches: SemanticField[];
    filterGroups: SemanticFilterGroup[];
    actions: SemanticButton[];
  };
  sections: SemanticSection[];
  modal: SemanticModal | null;
  openMenu: SemanticMenu | null;
  hasComplexWidgets: boolean;
  url?: string;
}

export type SemanticPluginAction =
  | { type: 'click'; id: string }
  | { type: 'setValue'; id: string; value: string }
  | { type: 'setChecked'; id: string; checked: boolean }
  | { type: 'submit'; id: string }
  | { type: 'refreshSnapshot' };
