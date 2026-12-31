"
I am a node of a `CTRTree` holding either one leaf (`leaf`, then I have no children) or two children (`left`, `right`), with the smallest rectangle around what I hold and my height. I keep the tree balanced: the heights of my children differ by one at most. See `CTRTreeAbstractNode` for my role.

```
   adding to a leaf node:        [a]   ->    [ a b ]
                                             /     \
                                           [a]     [b]
```

## Examples

```
CTRTreeNode instanceDefault
```

## Implementation Notes

- Ported from Roassal's `RTNode`. `addLeaf:` goes down into the child whose rectangle grows the least (`leastEnlargedChildFor:`), recording the path; `rebalance:` then walks the path up and rotates the first unbalanced node with the next two nodes of the path, as an AVL tree does (`rightRightZ:y:x:` and its three siblings). Rotations change nodes in place, so the root object never changes.
- Paths are associations `isRight -> node`, from the top; `pathTo:` only searches children whose rectangle contains the rectangle of the leaf.
"
Class {
	#name : 'CTRTreeNode',
	#superclass : 'CTRTreeAbstractNode',
	#instVars : [
		'leaf',
		'left',
		'right',
		'rectangle',
		'height'
	],
	#category : 'Containers-RTree',
	#package : 'Containers-RTree'
}

{ #category : 'instances' }
CTRTreeNode class >> instanceDefault [
	"A node holding the default leaf alone."

	<sampleInstance>
	^ self leaf: CTRTreeLeaf instanceDefault
]

{ #category : 'instance creation' }
CTRTreeNode class >> leaf: aLeaf [
	"Answer a node holding aLeaf alone."

	^ self new setLeaf: aLeaf
]

{ #category : 'adding' }
CTRTreeNode >> add: aLeaf path: aPath [
	"Add aLeaf below me, into the child whose rectangle grows the least, recording in aPath the nodes passed (isRight -> node). The tree may lose its balance: see rebalance:."

	self isLeaf
		ifTrue: [
			left := self class leaf: leaf.
			right := self class leaf: aLeaf.
			height := 2.
			leaf := nil ]
		ifFalse: [
			| child |
			child := self leastEnlargedChildFor: aLeaf.
			aPath add: right == child -> child.
			child add: aLeaf path: aPath.
			height := (left height max: right height) + 1 ].
	rectangle := left rectangle merge: right rectangle
]

{ #category : 'adding' }
CTRTreeNode >> addLeaf: aLeaf [

	| path |
	path := OrderedCollection with: nil -> self.
	self add: aLeaf path: path.
	self rebalance: path
]

{ #category : 'removing' }
CTRTreeNode >> becomeCopyOf: aNode [
	"Take the place of aNode: its leaf, children, rectangle and height."

	leaf := aNode leaf.
	left := aNode left.
	right := aNode right.
	rectangle := aNode rectangle.
	height := aNode height
]

{ #category : 'accessing' }
CTRTreeNode >> children [

	^ self isLeaf
		  ifTrue: [ #(  ) ]
		  ifFalse: [
			  {
				  left.
				  right } ]
]

{ #category : 'enumerating' }
CTRTreeNode >> childrenDo: aBlock [

	self isLeaf ifTrue: [ ^ self ].
	aBlock value: left.
	aBlock value: right
]

{ #category : 'accessing' }
CTRTreeNode >> height [

	^ height
]

{ #category : 'accessing' }
CTRTreeNode >> height: anInteger [

	height := anInteger
]

{ #category : 'testing' }
CTRTreeNode >> includesPoint: aPoint [

	^ aPoint >= rectangle origin and: [ aPoint <= rectangle corner ]
]

{ #category : 'testing' }
CTRTreeNode >> isBalanced [
	"Answer whether the heights of my two children differ by one at most."

	^ self isLeaf or: [ (left height - right height) abs <= 1 ]
]

{ #category : 'testing' }
CTRTreeNode >> isEmpty [

	^ false
]

{ #category : 'testing' }
CTRTreeNode >> isLeaf [

	^ left isNil and: [ right isNil ]
]

{ #category : 'testing' }
CTRTreeNode >> isTotallyBalanced [
	"Answer whether every node below me is balanced; for checking only, it walks the whole tree."

	^ self isBalanced and: [ self children allSatisfy: [ :each | each isTotallyBalanced ] ]
]

{ #category : 'accessing' }
CTRTreeNode >> leaf [

	^ leaf
]

{ #category : 'adding' }
CTRTreeNode >> leastEnlargedChildFor: aLeaf [
	"Answer the child whose rectangle grows the least to hold aLeaf; on a tie, the smaller one."

	| leftArea rightArea leftGrowth rightGrowth |
	leftArea := left rectangle area.
	rightArea := right rectangle area.
	leftGrowth := (left rectangle merge: aLeaf rectangle) area - leftArea.
	rightGrowth := (right rectangle merge: aLeaf rectangle) area - rightArea.
	leftGrowth = rightGrowth ifTrue: [
		^ leftArea < rightArea
			  ifTrue: [ left ]
			  ifFalse: [ right ] ].
	^ leftGrowth < rightGrowth
		  ifTrue: [ left ]
		  ifFalse: [ right ]
]

{ #category : 'searching' }
CTRTreeNode >> leavesAtPoint: aPoint into: aCollection [

	(self includesPoint: aPoint) ifFalse: [ ^ self ].
	self isLeaf
		ifTrue: [ aCollection add: leaf ]
		ifFalse: [ self childrenDo: [ :each | each leavesAtPoint: aPoint into: aCollection ] ]
]

{ #category : 'enumerating' }
CTRTreeNode >> leavesDo: aBlock [

	self isLeaf
		ifTrue: [ aBlock value: leaf ]
		ifFalse: [ self childrenDo: [ :each | each leavesDo: aBlock ] ]
]

{ #category : 'searching' }
CTRTreeNode >> leavesTouching: aRectangle into: aCollection [

	(self touches: aRectangle) ifFalse: [ ^ self ].
	self isLeaf
		ifTrue: [ aCollection add: leaf ]
		ifFalse: [ self childrenDo: [ :each | each leavesTouching: aRectangle into: aCollection ] ]
]

{ #category : 'accessing' }
CTRTreeNode >> left [

	^ left
]

{ #category : 'accessing' }
CTRTreeNode >> left: aNode [

	left := aNode
]

{ #category : 'balancing' }
CTRTreeNode >> leftLeftZ: z y: y x: x [

	| node |
	node := self class new.
	node
		left: y right;
		right: z right;
		recomputeRectangle.
	z
		left: x;
		right: node;
		recomputeRectangle
]

{ #category : 'balancing' }
CTRTreeNode >> leftRightZ: z y: y x: x [

	| node |
	node := self class new.
	node
		left: y left;
		right: x left;
		recomputeRectangle.
	y
		left: node;
		right: x right;
		recomputeRectangle.
	self leftLeftZ: z y: y x: node
]

{ #category : 'searching' }
CTRTreeNode >> pathTo: aLeaf [

	| path |
	path := OrderedCollection new.
	self pathTo: aLeaf into: path isRight: nil.
	^ path
]

{ #category : 'searching' }
CTRTreeNode >> pathTo: aLeaf into: aPath isRight: aBoolean [
	"Add to the front of aPath the nodes from me to the node holding aLeaf, each with whether it is a right child, when aLeaf is below me. Only the children whose rectangle holds the rectangle of aLeaf are searched."

	(rectangle containsRect: aLeaf rectangle) ifFalse: [ ^ self ].
	self isLeaf ifTrue: [
		leaf == aLeaf ifTrue: [ aPath addFirst: aBoolean -> self ].
		^ self ].
	left pathTo: aLeaf into: aPath isRight: false.
	aPath ifEmpty: [ right pathTo: aLeaf into: aPath isRight: true ].
	aPath ifNotEmpty: [ aPath addFirst: aBoolean -> self ]
]

{ #category : 'balancing' }
CTRTreeNode >> rebalance: aPath [
	"Walk aPath (isRight -> node) back from the bottom: the first node out of balance is rotated with the next two of the path, the heights above it are recomputed."

	| rotated |
	aPath size < 3 ifTrue: [ ^ self ].
	rotated := false.
	(1 to: aPath size - 2) reverseDo: [ :index |
		| node |
		node := (aPath at: index) value.
		rotated
			ifTrue: [ node recomputeHeight ]
			ifFalse: [
				node isBalanced ifFalse: [
					rotated := true.
					self rotateZ: (aPath at: index) y: (aPath at: index + 1) x: (aPath at: index + 2) ] ] ]
]

{ #category : 'balancing' }
CTRTreeNode >> recomputeHeight [

	height := (left height max: right height) + 1
]

{ #category : 'balancing' }
CTRTreeNode >> recomputeRectangle [

	rectangle := left rectangle merge: right rectangle.
	self recomputeHeight
]

{ #category : 'accessing' }
CTRTreeNode >> rectangle [

	^ rectangle
]

{ #category : 'accessing' }
CTRTreeNode >> right [

	^ right
]

{ #category : 'accessing' }
CTRTreeNode >> right: aNode [

	right := aNode
]

{ #category : 'balancing' }
CTRTreeNode >> rightLeftZ: z y: y x: x [

	| node |
	node := self class new.
	node
		left: x right;
		right: y right;
		recomputeRectangle.
	y
		left: x left;
		right: node;
		recomputeRectangle.
	self rightRightZ: z y: y x: node
]

{ #category : 'balancing' }
CTRTreeNode >> rightRightZ: z y: y x: x [

	| node |
	node := self class new.
	node
		left: z left;
		right: y left;
		recomputeRectangle.
	z
		left: node;
		right: x;
		recomputeRectangle
]

{ #category : 'balancing' }
CTRTreeNode >> rotateZ: z y: y x: x [
	"Rotate the unbalanced node of z, whose child y and grandchild x (each isRight -> node) are on the longer side, as an AVL tree does."

	(y key and: [ x key ]) ifTrue: [ ^ self rightRightZ: z value y: y value x: x value ].
	(y key not and: [ x key not ]) ifTrue: [ ^ self leftLeftZ: z value y: y value x: x value ].
	(y key not and: [ x key ]) ifTrue: [ ^ self leftRightZ: z value y: y value x: x value ].
	^ self rightLeftZ: z value y: y value x: x value
]

{ #category : 'initialization' }
CTRTreeNode >> setLeaf: aLeaf [

	leaf := aLeaf.
	height := 1.
	rectangle := aLeaf rectangle
]

{ #category : 'testing' }
CTRTreeNode >> touches: aRectangle [

	^ rectangle origin <= aRectangle corner and: [ aRectangle origin <= rectangle corner ]
]
