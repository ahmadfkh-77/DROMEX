/**
 * DEC-733. Two devices without internet can take from the same batch, and together more than it had. Both really happened,
 * so both are saved, and the page says so as it does for diesel. A batch that a person closed is settled.
 */
export type OverusedBatch={batchNumber:string;amount:number};
export function overusedBatches<Batch extends{batchNumber:string;recordStatus:string;closure:unknown}>(batches:readonly Batch[],left:(batch:Batch)=>number,least:number):OverusedBatch[]{
  return batches.filter(batch=>batch.recordStatus==='Active'&&!batch.closure&&left(batch)<-least).map(batch=>({batchNumber:batch.batchNumber,amount:-left(batch)}));
}
export const overuseText=(batchNumber:string,amount:string)=>`Overfill Alert: ${amount} more was taken from ${batchNumber} than it had. Everything is saved. The alert stays until the wrong use or the amount of the batch is corrected.`;
