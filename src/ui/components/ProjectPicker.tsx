import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import {Text,View} from 'react-native';

import {placeName} from '../../domain/projectPlace';
import {useNewsCount} from '../sharing';
import {colors,typography} from '../theme';
import {SearchableSelect,type SelectOption} from './SearchableSelect';

type ProjectNode={id:string;name:string;parentProjectId?:string|null};
export const SUB_PROJECT_ISSUE='Choose the sub-project.';
const ProjectTreeContext=createContext<ProjectNode[]>([]);

/** DEC-585. Which projects are sub-projects, read once per screen visit so every picker agrees. */
export function ProjectTreeProvider({load,reloadKey,children}:{load:()=>Promise<ProjectNode[]>;reloadKey:string;children:ReactNode}){
  const[projects,setProjects]=useState<ProjectNode[]>([]);
  const news=useNewsCount();
  useEffect(()=>{let active=true;load().then(all=>{if(active)setProjects(all);}).catch(()=>{});return()=>{active=false;};},[load,reloadKey,news]);
  return <ProjectTreeContext.Provider value={projects}>{children}</ProjectTreeContext.Provider>;
}

export function useProjectTree(){
  const projects=useContext(ProjectTreeContext);
  const byId=new Map(projects.map(project=>[project.id,project]));
  const mainIdOf=(id:string)=>byId.get(id)?.parentProjectId??id;
  const hasSubProjects=(id:string)=>projects.some(project=>project.parentProjectId===id);
  // True while a record would be saved on a main project that has sub-projects. `previousId` is the project a record
  // is already saved on: an old General record may keep it.
  const needsSubProject=(id:string,previousId?:string|null)=>Boolean(id)&&id!==previousId&&hasSubProjects(id);
  const subProjectIssues=(id:string,previousId?:string|null)=>needsSubProject(id,previousId)?[SUB_PROJECT_ISSUE]:[];
  /** The location name of a sub-project, else null. */
  const subNameOf=(id:string)=>byId.get(id)?.parentProjectId?byId.get(id)!.name:null;
  /** "Main · Location" for a sub-project, else `fallback`. */
  const nameOf=(id:string,fallback:string)=>{const node=byId.get(id),main=node?.parentProjectId?byId.get(node.parentProjectId):undefined;return node&&main?placeName(main.name,node.name):fallback;};
  return{byId,mainIdOf,hasSubProjects,needsSubProject,subProjectIssues,subNameOf,nameOf};
}

/**
 * DEC-585. The one project + sub-project picker. `options` are the projects the screen offers (mains and sub-projects,
 * flat); `selectedId` is the id the record is saved on. Picking a project that has sub-projects shows a second box.
 * `allLocationsLabel` is for filters: the sub-project box then offers the whole project instead of being required.
 */
export function ProjectPicker({label,options,selectedId,onSelect,placeholder='Select project',variant,allowClear,allLocationsLabel,previousId}:{previousId?:string|null;label:string;options:SelectOption[];selectedId:string;onSelect:(id:string)=>void;placeholder?:string;variant?:'open';allowClear?:boolean;allLocationsLabel?:string}){
  const{byId,mainIdOf,hasSubProjects}=useProjectTree();
  const mains=new Map<string,SelectOption>();
  for(const option of options){
    const mainId=mainIdOf(option.id);
    if(mainId===option.id)mains.set(mainId,option);
    else if(!mains.has(mainId))mains.set(mainId,{...option,id:mainId,label:byId.get(mainId)?.name??option.label});
  }
  const mainId=selectedId?mainIdOf(selectedId):'';
  const subs=options.filter(option=>option.id!==mainId&&mainIdOf(option.id)===mainId).map(option=>({...option,label:byId.get(option.id)?.name??option.label}));
  const showSubs=Boolean(mainId)&&hasSubProjects(mainId);
  // A record already saved on the main project (General) keeps showing that choice.
  const keepsGeneral=Boolean(previousId)&&previousId===mainId;
  const general:SelectOption[]=allLocationsLabel?[{id:mainId,label:allLocationsLabel}]:keepsGeneral?[{id:mainId,label:'General'}]:[];
  return <View style={{gap:12}}>
    <SearchableSelect variant={variant} label={label} options={[...mains.values()]} selectedId={mainId} onSelect={onSelect} placeholder={placeholder} allowClear={allowClear}/>
    {showSubs?<SearchableSelect variant={variant} label={allLocationsLabel?'Sub-project':'Select sub-project *'} options={[...general,...subs]} selectedId={allLocationsLabel||keepsGeneral||selectedId!==mainId?selectedId:''} onSelect={onSelect} placeholder="Choose the sub-project"/>:null}
    {showSubs&&!allLocationsLabel&&!general.length&&!subs.length?<Text style={{...typography.helper,color:colors.muted}}>No active sub-project here. Reactivate one or add a new one on the project page.</Text>:null}
  </View>;
}
