import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

const page=readFileSync('desktop/src/app/index.html','utf8').replace(/\s+/g,'');

describe('the laptop page behaves like the phone screen',()=>{
  it('does not highlight text while dragging, so a drag moves the drawing',()=>{
    expect(page).toMatch(/body\{[^}]*user-select:none/);
  });
  it('keeps text selectable inside typing boxes',()=>{
    expect(page).toMatch(/input,textarea\{[^}]*user-select:text/);
  });
  it('draws diagram lettering in the same sans typeface as the screens, not serif',()=>{
    expect(page).toMatch(/svgtext\{[^}]*font-family:[^}]*sans-serif/i);
  });
});
