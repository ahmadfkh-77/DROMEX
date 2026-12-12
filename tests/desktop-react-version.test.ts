import {existsSync,readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

const version=(path:string)=>JSON.parse(readFileSync(path,'utf8')).version as string;

describe('the laptop program uses one React, the phone app\'s',()=>{
  it('does not carry its own different copy of React (a mismatch leaves a blank white window)',()=>{
    const own='desktop/node_modules/react/package.json';
    if(existsSync(own))expect(version(own)).toBe(version('node_modules/react/package.json'));
  });
  it('pins React to the same exact version as react-dom and the phone app',()=>{
    const desktop=JSON.parse(readFileSync('desktop/package.json','utf8'));
    expect(desktop.dependencies.react).toBe(version('node_modules/react/package.json'));
    expect(desktop.dependencies['react-dom']).toBe(desktop.dependencies.react);
  });
});

describe('the laptop build bundles React once',()=>{
  it('points every "react" import, including react-dom\'s own, at the phone app\'s copy',()=>{
    const build=readFileSync('desktop/build.mjs','utf8').replace(/\s+/g,'');
    expect(build).toContain("alias:{react:join(root,'node_modules','react')}");
  });
});
