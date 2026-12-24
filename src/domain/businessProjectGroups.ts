import type {BusinessReportData,WorkbookRow} from './businessReports';
import {MAIN_OWN_RECORDS_LABEL,placeName} from './projectPlace';

/**
 * Step D, D9 (DEC-591 (5)). Business Excel groups locations under their main project. Every per-record row with a project
 * gets these cells at its end; they are empty outside a whole project (a project without sub-projects, an archived
 * sub-project, or no project). Grouping uses project ids only, never names.
 */
export type BusinessProjectPlace={mainId:string;mainName:string;location:string|null};
export type BusinessPlaceProject={id:string;name:string;parentProjectId:string|null;archived:boolean};
export type BusinessPlaces={places:Map<string,BusinessProjectPlace>;archivedSubProjectIds:string[]};

/** A family is a non-archived project with at least one non-archived sub-project (R1). */
export function businessPlaces(projects:readonly BusinessPlaceProject[]):BusinessPlaces{
  const byId=new Map(projects.map(project=>[project.id,project])),places=new Map<string,BusinessProjectPlace>();
  for(const sub of projects){
    const main=sub.parentProjectId?byId.get(sub.parentProjectId):undefined;
    if(!main||sub.archived||main.archived)continue;
    places.set(main.id,{mainId:main.id,mainName:main.name,location:MAIN_OWN_RECORDS_LABEL});
    places.set(sub.id,{mainId:main.id,mainName:main.name,location:placeName(main.name,sub.name)});
  }
  return{places,archivedSubProjectIds:projects.filter(project=>project.parentProjectId&&project.archived).map(project=>project.id)};
}

/** Appends the place cells. `withLocation` is false for Project Summary, which already has a `Location` column (the site). */
export function withProjectPlace(rows:readonly WorkbookRow[],places:BusinessPlaces['places'],withLocation=true):WorkbookRow[]{
  return rows.map(row=>{
    const place=places.get(String(row['Project ID']??''));
    const out:WorkbookRow={...row,'Main Project ID':place?.mainId??null,'Main Project':place?.mainName??null};
    if(withLocation)out.Location=place?.location??null;
    return out;
  });
}

const compare=(left:string,right:string)=>{const a=left.toLowerCase(),b=right.toLowerCase();return a<b?-1:a>b?1:0;};
const isOwn=(row:WorkbookRow)=>row['Main Project ID']!=null&&row['Project ID']===row['Main Project ID'];

/**
 * Sheet order: by main project (or project) name, its locations, then its own records; rows with no project last. Stable, so
 * records keep their date order inside a location. A workbook with no whole project keeps its order unchanged.
 */
export function sortByProjectPlace(rows:readonly WorkbookRow[],data:Pick<BusinessReportData,'projects'>,placeKey:'Location'|'Project'='Location'):WorkbookRow[]{
  if(!rows.some(row=>row['Main Project ID']!=null))return[...rows];
  const names=new Map(data.projects.map(project=>[project['Project ID'],String(project.Project??'')]));
  const key=(row:WorkbookRow)=>({
    none:row['Project ID']==null?1:0,
    main:String(row['Main Project']??row.Project??names.get(row['Project ID']??null)??''),
    mainId:String(row['Main Project ID']??row['Project ID']??''),
    own:isOwn(row)?1:0,
    place:row['Main Project ID']==null?'':String(row[placeKey]??row.Project??''),
  });
  return rows.map(row=>({row,key:key(row)}))
    .sort((a,b)=>a.key.none-b.key.none||compare(a.key.main,b.key.main)||compare(a.key.mainId,b.key.mainId)||a.key.own-b.key.own||compare(a.key.place,b.key.place))
    .map(entry=>entry.row);
}

export const PROJECT_GROUPS_SHEET='Project Groups';
export const ALL_LOCATIONS_LABEL=`All locations incl. ${MAIN_OWN_RECORDS_LABEL}`;

type Source={label:'Company loads'|'Supplier loads';rows:readonly WorkbookRow[];quantityKey:string};
type Group={cells:WorkbookRow;sort:(string|number)[];records:number;quantity:number;cents:number;priced:number};

const settle=(value:number)=>Number(value.toFixed(6));

/**
 * The "Project Groups" rows: subtotals per location, then per main project (and per project without sub-projects), for each
 * material and unit, over Active records only. Units and materials are never added together, nor are company loads (sales)
 * and supplier loads (purchases). Archived sub-projects are left out (DEC-591). Empty when no record is in a whole project.
 */
export function projectGroupRows(data:BusinessReportData,sources:readonly Source[]):WorkbookRow[]{
  if(!sources.some(source=>source.rows.some(row=>row['Record Status']==='Active'&&row['Main Project ID']!=null)))return[];
  const archived=new Set(data.archivedSubProjectIds??[]),out:WorkbookRow[]=[],withSource=sources.length>1;
  for(const source of sources){
    const locations=new Map<string,Group>(),projects=new Map<string,Group>();
    for(const row of source.rows){
      const projectId=row['Project ID']==null?'':String(row['Project ID']);
      if(!projectId||row['Record Status']!=='Active'||archived.has(projectId))continue;
      const mainId=row['Main Project ID']==null?null:String(row['Main Project ID']);
      const projectName=String(row['Main Project']??data.projects.find(project=>project['Project ID']===projectId)?.Project??row.Project??'');
      const item=String(row.Item??''),unit=String(row.Unit??''),material=String(row['Item ID']??item);
      const add=(map:Map<string,Group>,key:string,cells:WorkbookRow,sort:(string|number)[])=>{
        const group=map.get(key)??{cells,sort,records:0,quantity:0,cents:0,priced:0};
        group.records+=1;group.quantity=settle(group.quantity+Number(row[source.quantityKey]??0));
        if(row['Final Total USD']!=null){group.cents+=Math.round(Number(row['Final Total USD'])*100);group.priced+=1;}
        map.set(key,group);
      };
      const projectKey=mainId??projectId,itemSort=[item.toLowerCase(),material,unit];
      // A project without sub-projects has no main project: its name is the Location (approved mockup).
      const base=(level:string,location:string|null):WorkbookRow=>({Level:level,...(withSource?{Source:source.label}:{}),'Main Project ID':mainId,'Main Project':mainId?projectName:null,Location:mainId?location:projectName,Item:item,Unit:unit});
      if(mainId){
        const own=isOwn(row)?1:0,location=String(row.Location);
        add(locations,JSON.stringify([projectId,material,unit]),base('Location',location),[projectName.toLowerCase(),projectKey,own,location.toLowerCase(),...itemSort]);
      }
      add(projects,JSON.stringify([projectKey,material,unit]),base('Project',ALL_LOCATIONS_LABEL),[projectName.toLowerCase(),projectKey,...itemSort]);
    }
    const ordered=(map:Map<string,Group>)=>[...map.values()].sort((a,b)=>{
      for(let index=0;index<a.sort.length;index+=1){const left=a.sort[index]!,right=b.sort[index]!;if(left!==right)return left<right?-1:1;}
      return 0;
    });
    for(const group of [...ordered(locations),...ordered(projects)])out.push({...group.cells,Records:group.records,Quantity:group.quantity,'Final Total USD':group.priced?group.cents/100:null,'Unpriced Records':group.records-group.priced});
  }
  return out;
}
