import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';

import type {DirectoryGroupRepository} from '../../data/repositories/DirectoryGroupRepository';
import {useNewsCount} from '../sharing';
import {buildGroupIndex,emptyGroupIndex,type GroupIndex} from '../../domain/groupedPicker';

/** DEC-563. Gives every saved-record picker the directory groups without passing them through each screen. */
const GroupsContext=createContext<DirectoryGroupRepository|null>(null);

export function DirectoryGroupsProvider({repository,children}:{repository:DirectoryGroupRepository;children:ReactNode}){
  return <GroupsContext.Provider value={repository}>{children}</GroupsContext.Provider>;
}

/**
 * Read once when the picker appears; screens are remounted on navigation, so a change made on the
 * directory screens is seen the next time. Inactive records are included so a linked one in a correction
 * keeps its heading. Changing `version` reads them again (a record was just added from the picker). Without a provider, or if reading fails, pickers stay flat lists as before.
 */
export function useGroupIndex(version=0):GroupIndex{
  const repository=useContext(GroupsContext);
  const[index,setIndex]=useState<GroupIndex>(emptyGroupIndex);
  const news=useNewsCount();
  useEffect(()=>{
    if(!repository)return;
    let active=true;
    repository.listGroupedRecords({includeInactive:true}).then(grouped=>{if(active)setIndex(buildGroupIndex(grouped));}).catch(()=>{if(active)setIndex(emptyGroupIndex);});
    return()=>{active=false;};
  },[repository,news,version]);
  return index;
}
