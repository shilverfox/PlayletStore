const React=require('react');
const {create,act}=require('react-test-renderer');
jest.mock('react-native',()=>({View:'View',Text:'Text',Image:'Image'}));
const {LocalModuleResourceSample}=require('../modules/LocalModuleResourceSample.js');
global.IS_REACT_ACT_ENVIRONMENT=true;
const trees=[];
afterEach(async()=>{for(const tree of trees.splice(0))await act(async()=>tree.unmount());});
test('actual RN consumer withholds module-ready until font result and native image onLoad',async()=>{
 let font;let ready=0;
 const resources={imagePath:'sample.png',fontPath:'font.ttf',service:{resolveImage:async()=>({uri:'file:///sample.png'}),registerFont:()=>new Promise(r=>font=r)}};
 let tree;await act(async()=>{tree=create(React.createElement(LocalModuleResourceSample,{resources,onReady:()=>ready++,label:'A'}));});trees.push(tree);
 expect(ready).toBe(0);expect(tree.root.findAllByType('Image')).toHaveLength(0);
 await act(async()=>font({fontFamily:'VerifiedFont'}));expect(ready).toBe(0);
 await act(async()=>tree.root.findByType('Image').props.onLoad());expect(ready).toBe(1);
 await act(async()=>tree.root.findByType('Image').props.onLoad());expect(ready).toBe(1);
 expect(tree.root.findAllByType('Text').some(item=>item.props.style?.fontFamily==='VerifiedFont')).toBe(true);
});
test('actual RN consumer resource rejection or native image error cannot ACK module-ready',async()=>{
 let ready=0;
 for(const rejected of [true,false]){
  const resources={imagePath:'sample.png',fontPath:'font.ttf',service:{resolveImage:async()=>{if(rejected)throw Error('private error');return {uri:'file:///sample.png'};},registerFont:async()=>({fontFamily:'VerifiedFont'})}};
  let tree;await act(async()=>{tree=create(React.createElement(LocalModuleResourceSample,{resources,onReady:()=>ready++,label:'A'}));});trees.push(tree);
  if(!rejected)await act(async()=>tree.root.findByType('Image').props.onError());
  expect(ready).toBe(0);expect(JSON.stringify(tree.toJSON())).not.toContain('private error');
 }
});
test('actual RN consumer unmount ignores late resource completion',async()=>{
 let finish;let ready=0;
 const resources={imagePath:'sample.png',fontPath:'font.ttf',service:{resolveImage:()=>new Promise(r=>finish=r),registerFont:async()=>({fontFamily:'VerifiedFont'})}};
 let tree;await act(async()=>{tree=create(React.createElement(LocalModuleResourceSample,{resources,onReady:()=>ready++,label:'A'}));});
 await act(async()=>tree.unmount());await act(async()=>finish({uri:'file:///sample.png'}));expect(ready).toBe(0);
});
test('actual RN consumer rejects stale image event after resource identity changes',async()=>{
 let ready=0;
 const make=id=>({imagePath:'sample.png',fontPath:'font.ttf',service:{resolveImage:async()=>({uri:'file:///'+id+'.png'}),registerFont:async()=>({fontFamily:'Font'+id})}});
 let tree;await act(async()=>{tree=create(React.createElement(LocalModuleResourceSample,{resources:make('one'),onReady:()=>ready++,label:'A'}));});trees.push(tree);
 const oldEvent=tree.root.findByType('Image').props.onLoad;
 await act(async()=>tree.update(React.createElement(LocalModuleResourceSample,{resources:make('two'),onReady:()=>ready++,label:'A'})));
 await act(async()=>oldEvent());expect(ready).toBe(0);
 await act(async()=>tree.root.findByType('Image').props.onLoad());expect(ready).toBe(1);
});
