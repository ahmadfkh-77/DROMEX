/**
 * Runs the program's start-up and never lets it fail silently: a failure before the window would otherwise leave
 * DROMEX running but invisible. The log holds step names and error messages only, never records.
 */
export type StartupUi={record:(line:string)=>void;showError:(message:string)=>void;quit:()=>void};

export async function startSafely(start:(step:(name:string)=>void)=>Promise<void>,ui:StartupUi):Promise<void>{
  let current='starting';
  // A log that cannot be written must not stop the program or hide the real error.
  const record=(line:string)=>{try{ui.record(line);}catch{/* the message on screen still says what failed */}};
  try{
    await start(name=>{current=name;record(name);});
    record('started');
  }catch(cause){
    const reason=cause instanceof Error?cause.message:'Unknown error.';
    record(`failed while ${current}: ${reason}`);
    ui.showError(`DROMEX stopped while ${current}.\n\n${reason}\n\nYour records have not been deleted.`);
    ui.quit();
  }
}
