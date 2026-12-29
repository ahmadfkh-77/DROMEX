/**
 * DEC-737. The test app is a program of its own to Windows. Its records lie in a folder that is named here, because the
 * real program's folder must never be opened by it, whatever the installer does with the names.
 */
export type Program={name:string;/** Beside the folder of the real program; null: the folder it always had. */ownFolder:string|null};
export const programOf=(testApp:boolean):Program=>testApp?{name:'DROMEX Test',ownFolder:'DROMEX Test'}:{name:'DROMEX',ownFolder:null};
