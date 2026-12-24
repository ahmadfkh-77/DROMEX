/** Starts the phone app's own App component in the laptop window. */
import {Component,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';

import App from '../../../App';
import {setBridge} from './bridge';

type Reply={ok:true;value:unknown}|{ok:false;message:string};
declare global{interface Window{dromexHost:{folders:{documentDirectory:string;cacheDirectory:string;computerName:string};call(method:string,args:unknown[]):Promise<Reply>}}}

const host=window.dromexHost;
setBridge({...host.folders,async call(method,...args){const reply=await host.call(method,args);if(!reply.ok)throw new Error(reply.message);return reply.value;}});

class Failure extends Component<{children:ReactNode},{message:string|null}>{
  state={message:null as string|null};
  static getDerivedStateFromError(cause:unknown){return{message:cause instanceof Error?cause.message:'Unknown problem.'};}
  render(){return this.state.message===null?this.props.children:<p style={{padding:24,fontFamily:'Segoe UI'}}>DROMEX could not continue: {this.state.message}<br/>Close the window and open it again.</p>;}
}

createRoot(document.getElementById('root')!).render(<Failure><App/></Failure>);
