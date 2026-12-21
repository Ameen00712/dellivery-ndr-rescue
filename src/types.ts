export type Lang = 'en' | 'hi' | 'hinglish' | 'ta';
export type Slot = 'morning' | 'afternoon' | 'evening';
export type ActionType = 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out';
export type ConvStatus =
  | 'awaiting_customer'
  | 'resolved'
  | 'resolved_rto'
  | 'opted_out'
  | 'closed'
  | 'needs_human'
  | 'human';

export interface NdrCustomer {
  name: string;
  phone?: string;
  preferred_language?: string | null;
}

export interface NdrAddress {
  line1: string;
  city: string;
  pincode: string;
  landmark?: string | null;
}

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark?: string;
  attempt_no?: number;
  attempted_at?: string;
  payment_mode?: string;
  cod_amount?: number;
  customer: NdrCustomer;
  address: NdrAddress;
  items?: { sku?: string; name?: string; qty?: number }[];
  status?: string;
}

export interface Pending {
  type: ActionType;
  body: Record<string, unknown>;
  summary?: string;
}

export interface AddressValue extends Record<string, unknown> {
  line1: string;
  landmark: string;
  city?: string;
  pincode: string;
}

export interface Outcome {
  action: 'reattempt' | 'address_update' | 'prepaid' | 'rto' | 'opt_out' | 'close_politely';
  date?: string;
  slot?: Slot;
  line1?: string;
  landmark?: string;
  city?: string;
  pincode?: string;
  mode?: string;
  payment_link?: string;
  reason?: string;
}

export interface ConvState {
  name?: string;
  cod?: number;
  partialAddress?: { line1: string; landmark: string };
  dayOffset?: number;
  unclear?: number;
  phone_masked?: string;
  initial_address?: { line1: string; city: string; pincode: string };
  item?: string;
}

export interface Conversation {
  id: string;
  token: string;
  tenant: string;
  ndr_id: string;
  awb: string;
  brand: string;
  reason: string;
  city: string;
  language: Lang;
  status: ConvStatus;
  state: ConvState;
  pending: Pending | null;
  outcome: Outcome | null;
  takeover: number;
  reminders: number;
  llm_inr: number;
  last_intent: string | null;
  created_at: number;
  last_agent_at: number | null;
  last_customer_at: number | null;
  resolved_at: number | null;
  demo: number;
}

export interface Message {
  id?: number;
  conversation_id?: string;
  sender: 'agent' | 'customer' | 'ops';
  text: string;
  at: number;
}

export interface TimelineEvent {
  id?: number;
  conversation_id?: string;
  awb: string;
  event: string;
  detail: string;
  at: number;
}

export interface BrandConfig {
  tone: 'friendly' | 'formal';
  allowedActions: ('reattempt' | 'address_update' | 'prepaid' | 'rto')[];
  languages: Lang[];
  reminderAfterMinutes: number;
}

export interface TmsWriteResult {
  data: Record<string, unknown>;
  replayed: boolean;
}

export interface TmsLike {
  checkPincode(pin: string): Promise<{ valid: boolean; serviceable: boolean; pincode: string }>;
  write(
    awb: string,
    action: ActionType,
    body: Record<string, unknown>,
    idemKey: string,
    onAttempt?: (attempt: number, error?: unknown) => void,
  ): Promise<TmsWriteResult>;
  getNdrByAwb?(awb: string): Promise<NdrEvent | null>;
  getShipment?(awb: string): Promise<Record<string, unknown> | null>;
}
