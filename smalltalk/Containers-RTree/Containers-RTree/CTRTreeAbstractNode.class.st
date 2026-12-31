"
I am a node of the tree of a `CTRTree`, following the null object pattern: `CTRTreeNilNode` is the empty tree, `CTRTreeNode` holds either one leaf or two children. I define what a search, an addition or a balance check answers on an empty tree.

```
        node (rectangle around both)
        /                \
   node                  node
   /    \               /    \
 leaf  leaf           leaf   leaf
```

## Examples

```
CTRTreeAbstractNode instanceDefault
```

## Usage

1. `CTRTree` starts with a `CTRTreeNilNode` as its root; `addLeaf:` answers the node replacing the receiver, so the first addition turns the root into a `CTRTreeNode`.
2. The tree asks its root for the leaves at a point or touching a rectangle (`leavesAtPoint:into:`, `leavesTouching:into:`), for the path to a leaf before removing it (`pathTo:`), and for its height and balance.
"
Class {
	#name : 'CTRTreeAbstractNode',
	#superclass : 'Object',
	#category : 'Containers-RTree',
	#package : 'Containers-RTree'
}

{ #category : 'instances' }
CTRTreeAbstractNode class >> instanceDefault [
	"A node holding one leaf; this abstract class answers an instance of a subclass."

	<sampleInstance>
	^ self == CTRTreeAbstractNode
		  ifTrue: [ CTRTreeNode leaf: CTRTreeLeaf instanceDefault ]
		  ifFalse: [ self new ]
]

{ #category : 'adding' }
CTRTreeAbstractNode >> addLeaf: aLeaf [
	"Answer the node replacing me once aLeaf is added below me."

	^ self subclassResponsibility
]

{ #category : 'accessing' }
CTRTreeAbstractNode >> height [

	^ 0
]

{ #category : 'testing' }
CTRTreeAbstractNode >> isBalanced [

	^ true
]

{ #category : 'testing' }
CTRTreeAbstractNode >> isEmpty [

	^ true
]

{ #category : 'testing' }
CTRTreeAbstractNode >> isTotallyBalanced [

	^ true
]

{ #category : 'searching' }
CTRTreeAbstractNode >> leavesAtPoint: aPoint into: aCollection [
	"Add to aCollection the leaves below me whose rectangle holds aPoint."

	
]

{ #category : 'enumerating' }
CTRTreeAbstractNode >> leavesDo: aBlock [
	"Evaluate aBlock with each leaf below me."

	
]

{ #category : 'searching' }
CTRTreeAbstractNode >> leavesTouching: aRectangle into: aCollection [
	"Add to aCollection the leaves below me whose rectangle shares a point with aRectangle."

	
]

{ #category : 'searching' }
CTRTreeAbstractNode >> pathTo: aLeaf [
	"Answer the path from me to the node holding aLeaf: associations (isRight -> node), empty when aLeaf is not below me."

	^ #(  )
]

{ #category : 'accessing' }
CTRTreeAbstractNode >> rectangle [

	^ 0 @ 0 corner: 0 @ 0
]
