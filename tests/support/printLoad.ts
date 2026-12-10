import type {ConfirmedLoad} from '../../src/domain/loads';

/** A priced, converted, signed load with made-up values, for the printed-receipt tests. */
export const printLoad:ConfirmedLoad={
  quantityMethod:'direct',netWeightKg:null,convertedQuantity:49.745,billedQuantity:49.745,subtotalUsd:3084.19,vatAmountUsd:339.26,finalTotalUsd:3423.45,
  id:'load-1',loadNumber:'ASP-00048',transactionNumber:'20261021-0150-00088',confirmedAt:'2026-10-21T09:57:31.000Z',customerName:'Road Works Ltd',projectName:'North Road',projectLocation:'North district',destinationAddress:null,
  itemName:'Asphalt',itemCode:'ASP',categoryName:'Asphalt',driverName:'Ali Driver',truckPlate:'T 123456',requestedQuantityKg:null,emptyWeightKg:null,fullWeightKg:null,conversionName:'kg to t',conversionRule:'1000 kg = 1 t',directQuantity:49745,directUnitName:'Kilogram',directUnitSymbol:'kg',outputUnitSymbol:'t',
  unitPriceUsd:62,vatRatePercent:11,paymentStatus:'Unpaid',signatureStatus:'Signed',signaturePaths:['M 10 20 L 100 80 L 250 40'],notes:null,companyName:'DROMEX Asphalt',companyAddress:'Hasbaya',companyPhone:'+961 70 123 456',companyEmail:'info@dromex.example',companyTaxVatNumber:'601',companyReceiptFooter:'Thank you',companyLogoUri:null,
  supplierSignature:{signerId:'s',name:'Sample Signer',jobTitle:'Plant Manager',department:'Operations',display:'name_with_signature',signature:['M 5 5 L 300 130']},
  status:'Active',cancellationReason:null,cancelledAt:null,correctionHistory:[],
};
