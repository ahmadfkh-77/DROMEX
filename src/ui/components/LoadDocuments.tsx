import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { truckCrewRoleLabel, type TruckCrewRole } from '../../domain/people';
import { formatUsd } from '../../domain/loads';
import type { SignerSnapshot } from '../../domain/documentSigners';
import type { CopyKind, ReceiptIdentity } from '../../domain/receiptIdentity';
import { colors } from '../theme';

export type DocumentViewData = {
  quantityMethod: 'weighbridge' | 'direct';
  companyName: string; companyAddress: string | null; companyPhone: string | null;
  companyEmail: string | null; companyTaxVatNumber: string | null; companyReceiptFooter: string | null;
  /** DEC-504. The company load number; null or absent for a legacy load. On a draft it is the number the load will receive when confirmed. */
  loadNumber?: string | null;
  /** DEC-715. Says for each document which load it is about; absent on a draft. */
  identityOf?: (kind: CopyKind) => ReceiptIdentity;
  transactionNumber: string; dateTime: string; customerName: string; projectName: string | null; locationName?: string | null;
  destinationAddress: string | null; itemName: string; driverName: string;
  /** DEC-477. Role served on this load; absent or null on a pre-DEC-477 load, which reads Driver. */
  driverRole?: TruckCrewRole | null; truckPlate: string;
  requestedQuantityKg: number | null; emptyWeightKg: number | null; fullWeightKg: number | null;
  netWeightKg: number | null; convertedQuantity: number | null; outputUnitSymbol: string | null;
  unitPriceUsd: number | null; subtotalUsd: number | null; vatRatePercent: number | null;
  vatAmountUsd: number | null; finalTotalUsd: number | null;
  signaturePaths: string[];
  /** Phase 2. A direct quantity that used a conversion: what was entered and the rule applied. Absent on every other load. */
  enteredQuantity?: string | null; conversionRule?: string | null;
  /** DEC-503. The supplier's (Owner's) signature, under the driver's on the Delivery Authorization. */
  supplierSignature?: SignerSnapshot | null;
};

/**
 * `kind` and `paper` are optional: when a parent passes both it owns the choice (and its own controls), so
 * this view only draws the chosen document. Otherwise the view keeps its own Receipt / Authorization and paper toggles.
 */
export function LoadDocuments({ data, isDraft, kind, paper: controlledPaper, includeConversion = true }: { data: DocumentViewData; isDraft: boolean; kind?: 'receipt' | 'authorization'; paper?: '58' | '80'; includeConversion?: boolean }) {
  // DEC-562. Off hides what was entered and the rule applied; the quantity always shows.
  const entered = includeConversion ? data.enteredQuantity : null;
  const [ownTab, setTab] = useState<'receipt' | 'authorization'>('receipt');
  const [ownPaper, setPaper] = useState<'58' | '80'>('58');
  const controlled = kind !== undefined && controlledPaper !== undefined;
  const tab = controlled ? kind : ownTab;
  const paper = controlled ? controlledPaper : ownPaper;
  const identity = data.identityOf?.(tab);
  const loadNumber = identity ? identity.loadNumber : data.loadNumber;
  const missing = (value: string | number | null) => value === '' || value == null ? '—' : String(value);
  return (
    <View style={styles.wrapper}>
      {controlled ? null : <View style={styles.controls}>
        <Toggle label="Receipt" selected={tab === 'receipt'} onPress={() => setTab('receipt')} />
        <Toggle label="Delivery authorization" selected={tab === 'authorization'} onPress={() => setTab('authorization')} />
      </View>}
      {controlled ? null : <View style={styles.controls}>
        <Toggle label="58 mm" selected={paper === '58'} onPress={() => setPaper('58')} />
        <Toggle label="80 mm" selected={paper === '80'} onPress={() => setPaper('80')} />
      </View>}
      <View style={[styles.paper, paper === '80' && styles.paperWide]}>
        {isDraft ? <Text style={styles.draft}>DRAFT PREVIEW</Text> : null}
        <Text style={styles.company}>{missing(data.companyName)}</Text>
        {data.companyAddress ? <Text style={styles.contact}>{data.companyAddress}</Text> : null}
        {data.companyPhone ? <Text style={styles.contact}>{data.companyPhone}</Text> : null}
        {data.companyEmail ? <Text style={styles.contact}>{data.companyEmail}</Text> : null}
        {data.companyTaxVatNumber ? <Text style={styles.contact}>Tax/VAT: {data.companyTaxVatNumber}</Text> : null}
        <View style={styles.rule} />
        {identity?.mark ? <Text style={styles.provisional}>{identity.mark}</Text> : null}
        <Text style={styles.documentTitle}>{tab === 'receipt' ? 'RECEIPT' : 'DELIVERY AUTHORIZATION'}</Text>
        {loadNumber ? <View style={styles.loadNumberBand}><Line label="Load No." value={loadNumber} strong /></View> : null}
        {identity?.transaction ? <Line label="Transaction" value={identity.transaction} /> : null}
        {identity?.reference ? <Line label="Temporary ref." value={identity.reference} strong={identity.mark !== null} /> : null}
        <Line label="Date" value={data.dateTime ? new Date(data.dateTime).toLocaleString() : '—'} />
        <Line label="Customer" value={missing(data.customerName)} />
        {data.projectName ? <Line label="Project" value={data.projectName} /> : null}{data.locationName ? <Line label="Location" value={data.locationName} /> : null}
        <Line label="Item" value={missing(data.itemName)} />
        {tab === 'receipt' ? (
          <>
            {entered ? <><Line label="Entered" value={entered} /><Line label="Conversion" value={data.conversionRule ?? '—'} /></> : null}
            <Line label="Quantity" value={data.convertedQuantity == null ? '—' : `${data.convertedQuantity} ${data.outputUnitSymbol ?? ''}`} />
            <Line label="Unit price" value={data.unitPriceUsd == null ? 'Unpriced' : formatUsd(data.unitPriceUsd)} />
            {data.unitPriceUsd != null ? <><Line label="Subtotal" value={formatUsd(data.subtotalUsd)} />{(data.vatRatePercent ?? 0) > 0 ? <><Line label="VAT rate" value={`${data.vatRatePercent}%`} /><Line label="VAT amount" value={formatUsd(data.vatAmountUsd)} /></> : null}<Line label="Final total" value={formatUsd(data.finalTotalUsd)} strong /></> : null}
          </>
        ) : (
          <>
            {data.destinationAddress ? <Line label="Destination" value={data.destinationAddress} /> : null}
            <Line label={truckCrewRoleLabel(data.driverRole)} value={missing(data.driverName)} />
            <Line label="Truck plate" value={missing(data.truckPlate)} />
            {data.quantityMethod==='weighbridge'?<>{data.requestedQuantityKg != null ? <Line label="Requested quantity" value={`${data.requestedQuantityKg} kg`} /> : null}<Line label="Empty weight" value={data.emptyWeightKg == null ? '—' : `${data.emptyWeightKg} kg`} /><Line label="Full weight" value={data.fullWeightKg == null ? '—' : `${data.fullWeightKg} kg`} /><Line label="Net weight" value={data.netWeightKg == null ? '—' : `${data.netWeightKg} kg`} strong /><Line label="Converted quantity" value={data.convertedQuantity == null ? '—' : `${data.convertedQuantity} ${data.outputUnitSymbol ?? ''}`} /></>:<>{entered ? <Line label="Entered" value={entered} /> : null}<Line label="Quantity" value={data.convertedQuantity == null ? '—' : `${data.convertedQuantity} ${data.outputUnitSymbol ?? ''}`} strong /></>}
            {data.signaturePaths.length ? <View style={styles.signature}><Svg width="100%" height={80} viewBox="0 0 320 140">{data.signaturePaths.map((path,index)=><Path key={`${index}-${path.length}`} d={path} fill="none" stroke="#111" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"/>)}</Svg><Text style={styles.signatureLabel}>{truckCrewRoleLabel(data.driverRole)} signature: {data.driverName}</Text></View> : <Line label={`${truckCrewRoleLabel(data.driverRole)} signature`} value="Unsigned" />}
            {data.supplierSignature ? <View style={styles.signature}>{data.supplierSignature.display==='name_with_signature'&&data.supplierSignature.signature.length?<Svg width="100%" height={80} viewBox="0 0 320 140" preserveAspectRatio="xMidYMid meet">{data.supplierSignature.signature.map((path,index)=><Path key={`s${index}-${path.length}`} d={path} fill="none" stroke="#111" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"/>)}</Svg>:<Text style={styles.byName}>Signed by name</Text>}<Text style={styles.signatureLabel}>Supplier signature: {data.supplierSignature.name}</Text>{[data.supplierSignature.jobTitle,data.supplierSignature.department].filter(Boolean).length?<Text style={styles.signatureLabel}>{[data.supplierSignature.jobTitle,data.supplierSignature.department].filter(Boolean).join(' · ')}</Text>:null}</View> : null}
          </>
        )}
        {identity?.replaces ? <><View style={styles.rule} />{identity.title ? <Text style={styles.finalCopy}>{identity.title}</Text> : null}<Text style={styles.contact}>{identity.replaces}</Text></> : null}
        {data.companyReceiptFooter ? <><View style={styles.rule} /><Text style={styles.footer}>{data.companyReceiptFooter}</Text></> : null}
      </View>
      {isDraft ? <Text style={styles.previewNote}>Draft previews cannot be printed, shared, or exported.</Text> : null}
    </View>
  );
}

function Toggle({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) { return <TouchableOpacity onPress={onPress} style={[styles.toggle, selected && styles.toggleSelected]}><Text style={[styles.toggleText, selected && styles.toggleTextSelected]}>{label}</Text></TouchableOpacity>; }
function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) { return <View style={styles.line}><Text style={[styles.lineText, strong && styles.strong]}>{label}:</Text><Text style={[styles.value, strong && styles.strong]}>{value}</Text></View>; }
const styles = StyleSheet.create({
  wrapper: { gap: 12 }, controls: { flexDirection: 'row', gap: 8 }, toggle: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 9, padding: 9, alignItems: 'center', backgroundColor: colors.surface }, toggleSelected: { borderColor: colors.brand, backgroundColor: '#FBE9E4' }, toggleText: { color: colors.muted, fontSize: 12, fontWeight: '800' }, toggleTextSelected: { color: colors.brandDark },
  provisional: { color: colors.ink, fontSize: 16, fontWeight: '900', textAlign: 'center', letterSpacing: 2, borderWidth: 2, borderColor: colors.ink, paddingVertical: 5, marginBottom: 6 }, finalCopy: { color: colors.ink, fontWeight: '900', textAlign: 'center' },
  paper: { width: '78%', alignSelf: 'center', backgroundColor: '#FFF', borderWidth: 1, borderColor: colors.line, padding: 16, gap: 3 }, paperWide: { width: '100%', paddingHorizontal: 24 }, draft: { color: colors.warning, textAlign: 'center', fontWeight: '900', letterSpacing: 1 }, company: { color: '#111', textAlign: 'center', fontSize: 20, fontWeight: '900' }, contact: { color: '#333', textAlign: 'center', fontSize: 11 }, rule: { height: 1, backgroundColor: '#222', marginVertical: 9 }, loadNumberBand: { backgroundColor: '#FFF3D8', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 4 }, documentTitle: { color: '#111', textAlign: 'center', fontSize: 14, fontWeight: '900', marginBottom: 4 }, line: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 4 }, lineText: { width: '43%', color: '#222', fontSize: 11, fontWeight: '700' }, value: { flex: 1, color: '#111', fontSize: 11 }, strong: { fontWeight: '900' }, footer: { color: '#333', textAlign: 'center', fontSize: 10 }, previewNote: { color: colors.muted, textAlign: 'center', fontSize: 12 },
  signature: { borderTopWidth: 1, borderTopColor: '#AAA', marginTop: 5 }, signatureLabel: { color: '#222', fontSize: 10, textAlign: 'center' }, byName: { color: '#222', fontSize: 11, fontStyle: 'italic', textAlign: 'center', paddingVertical: 10 },
});
