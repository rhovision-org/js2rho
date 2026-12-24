"
I am an R-tree: a collection of values, each with a rectangle, that answers quickly which values lie at a point or touch a rectangle. I suit picking the shape under the mouse in a large drawing, or drawing only the shapes in the visible area: a search goes down only the branches whose rectangle can hold an answer, about log n nodes instead of all n.

```
   root: bounds of everything
    +--------------------------+
    | +---------+  +---------+ |   each node holds the smallest
    | | a   b   |  |  c  d   | |   rectangle around its children;
    | +---------+  +---------+ |   a point outside a node's
    +--------------------------+   rectangle skips the whole branch
```

Values are added with `add: anObject bounds: aRectangle`, or with `add:` when my `boundsBlock:` answers their rectangle. `valuesAtPoint:` and `valuesIn:` answer them in the order they were added, so the last one is the topmost, as in a drawing; `valueAtPoint:ifNone:` answers that topmost value.

## Examples

```
CTRTree examplePicking
```

## Design Rationale

- **Based on the R-tree of Roassal** (`RTreeCollection` and `RTNode` in github.com/pharo-graphics/RTree): the same height-balanced binary tree of rectangles, with AVL rotations, inserting into the child whose rectangle grows the least, and rebalancing along the path of a removal.
- **Any object, not a trait.** Roassal entries must use its `RTEntry` trait and know their parent and index; here a value is any object, its rectangle given when it is added (kept in a `CTRTreeLeaf`), so the tree serves Roassal, Bloc elements or the node bounds of a Laymina layout alike.
- **Insertion order instead of indexes.** Each value gets a rank when it is added; answers are sorted by rank, so overlapping values come back bottom to top. `update:bounds:` keeps the rank of a value that moved, adding a value again puts it on top.
- **Borders count.** A point on the border of a rectangle is in it, and two rectangles sharing only a border touch: a rectangle of size 0 (a point, a thin line) can be found.
- **An identity dictionary from values to leaves** gives `includes:`, `size`, `boundsOf:` and the leaf to remove without searching the tree; a value is held once (identity).
- Removing a value recomputes the rectangles above it, so they never keep the space of removed values.

## Usage

Create me with `new`, set a `boundsBlock:` if values know their rectangle, then `add:`, `update:` when a value moves, `remove:` when it goes. I am mutable and not thread-safe; the rectangles are mine, so a value that moves must be updated through me. Each search costs about log n plus the number of answers, sorting included.

## Implementation Notes

- `do:` enumerates in insertion order, which sorts the values: n log n.
- A removal may move the leaves of a whole subtree to keep the balance (`rebalanceAbove:`), as in Roassal.
- Precise hit tests (a circle, a curve) are the caller's: I compare rectangles only.
"
Class {
	#name : 'CTRTree',
	#superclass : 'Collection',
	#instVars : [
		'root',
		'leaves',
		'boundsBlock',
		'nextOrder'
	],
	#category : 'Containers-RTree',
	#package : 'Containers-RTree'
}

{ #category : 'examples' }
CTRTree class >> examplePicking [
	"Inspect what the overlapping squares answer at 70@70: the values there, bottom to top (#b #c), the topmost one (#c), and those touching a rectangle."

	<example>
	| tree |
	tree := self instanceOverlappingSquares.
	^ {
		  (tree valuesAtPoint: 70 @ 70).
		  (tree valueAtPoint: 70 @ 70 ifNone: [ nil ]).
		  (tree valuesIn: (0 @ 0 corner: 50 @ 50)) } inspect
]

{ #category : 'instances' }
CTRTree class >> instanceOverlappingSquares [
	"A tree of the symbols #a to #e, each in a 40 by 40 square, 20 to the right and down from the previous one: neighbors overlap."

	<sampleInstance>
	| tree |
	tree := self new.
	#( #a #b #c #d #e ) doWithIndex: [ :each :index | tree add: each bounds: (index * 20 @ (index * 20) extent: 40 @ 40) ].
	^ tree
]

{ #category : 'adding' }
CTRTree >> add: anObject [
	"Add anObject in the rectangle my bounds block answers for it."

	^ self add: anObject bounds: (boundsBlock value: anObject)
]

{ #category : 'adding' }
CTRTree >> add: anObject bounds: aRectangle [
	"Add anObject in aRectangle, on top of the values added before. A value I already hold moves to aRectangle and to the top."

	(leaves includesKey: anObject) ifTrue: [ self remove: anObject ].
	nextOrder := nextOrder + 1.
	self addLeaf: (CTRTreeLeaf object: anObject rectangle: aRectangle order: nextOrder).
	^ anObject
]

{ #category : 'private' }
CTRTree >> addLeaf: aLeaf [

	leaves at: aLeaf object put: aLeaf.
	root := root addLeaf: aLeaf
]

{ #category : 'accessing' }
CTRTree >> bounds [
	"Answer the smallest rectangle holding all my values, or nil when I am empty."

	^ self isEmpty
		  ifTrue: [ nil ]
		  ifFalse: [ root rectangle ]
]

{ #category : 'accessing' }
CTRTree >> boundsBlock: aBlock [
	"Set how add: and update: get the rectangle of a value: aBlock answers it for the value. By default, the value answers it to bounds."

	boundsBlock := aBlock
]

{ #category : 'accessing' }
CTRTree >> boundsOf: anObject [
	"Answer the rectangle anObject was added or updated with."

	^ (leaves at: anObject ifAbsent: [ ^ self errorNotFound: anObject ]) rectangle
]

{ #category : 'enumerating' }
CTRTree >> do: aBlock [
	"Evaluate aBlock with each of my values, in the order they were added."

	(self valuesInOrder: leaves values) do: aBlock
]

{ #category : 'accessing' }
CTRTree >> height [
	"Answer the number of levels of my tree: about log2 of my size."

	^ root height
]

{ #category : 'testing' }
CTRTree >> includes: anObject [

	^ leaves includesKey: anObject
]

{ #category : 'initialization' }
CTRTree >> initialize [

	super initialize.
	root := CTRTreeNilNode new.
	leaves := IdentityDictionary new.
	nextOrder := 0.
	boundsBlock := [ :each | each bounds ]
]

{ #category : 'testing' }
CTRTree >> isBalanced [
	"Answer whether the heights of the two children of every node differ by one at most; walks the whole tree."

	^ root isTotallyBalanced
]

{ #category : 'testing' }
CTRTree >> isEmpty [

	^ leaves isEmpty
]

{ #category : 'private' }
CTRTree >> rebalanceAbove: aPath [
	"Recompute the rectangles and heights of the nodes above the one removed at the end of aPath, bottom up. A node out of balance takes the place of its higher child and gets the leaves of the lower one again; it may move many leaves, but keeps the tree balanced."

	(1 to: aPath size - 2) reverseDo: [ :index |
		| node |
		node := (aPath at: index) value.
		node recomputeRectangle.
		node isBalanced ifFalse: [
			| lower higher |
			node left height < node right height
				ifTrue: [
					lower := node left.
					higher := node right ]
				ifFalse: [
					lower := node right.
					higher := node left ].
			node becomeCopyOf: higher.
			lower leavesDo: [ :each | node addLeaf: each ] ] ]
]

{ #category : 'removing' }
CTRTree >> remove: anObject ifAbsent: aBlock [

	| leaf |
	leaf := leaves removeKey: anObject ifAbsent: [ ^ aBlock value ].
	self removeLeaf: leaf.
	^ anObject
]

{ #category : 'removing' }
CTRTree >> removeAll [

	root := CTRTreeNilNode new.
	leaves := IdentityDictionary new
]

{ #category : 'private' }
CTRTree >> removeLeaf: aLeaf [
	"Replace the parent of the node holding aLeaf by the other child of that parent, then rebalance the nodes above."

	| path last parent |
	path := root pathTo: aLeaf.
	path size = 1 ifTrue: [ ^ root := CTRTreeNilNode new ].
	last := path last.
	parent := (path at: path size - 1) value.
	parent becomeCopyOf: (last key
		 ifTrue: [ parent left ]
		 ifFalse: [ parent right ]).
	self rebalanceAbove: path
]

{ #category : 'accessing' }
CTRTree >> size [

	^ leaves size
]

{ #category : 'adding' }
CTRTree >> update: anObject [
	"Move anObject to the rectangle my bounds block answers for it now, keeping its place in the order."

	^ self update: anObject bounds: (boundsBlock value: anObject)
]

{ #category : 'adding' }
CTRTree >> update: anObject bounds: aRectangle [
	"Move anObject to aRectangle, keeping its place in the order (for a value that moved or changed size)."

	| leaf |
	leaf := leaves at: anObject ifAbsent: [ ^ self errorNotFound: anObject ].
	self removeLeaf: leaf.
	self addLeaf: (CTRTreeLeaf object: anObject rectangle: aRectangle order: leaf order).
	^ anObject
]

{ #category : 'searching' }
CTRTree >> valueAtPoint: aPoint ifNone: aBlock [
	"Answer the topmost value whose rectangle holds aPoint (the last one added), or the value of aBlock when there is none."

	| found |
	found := OrderedCollection new.
	root leavesAtPoint: aPoint into: found.
	found ifEmpty: [ ^ aBlock value ].
	^ (found detectMax: [ :each | each order ]) object
]

{ #category : 'searching' }
CTRTree >> valuesAtPoint: aPoint [
	"Answer the values whose rectangle holds aPoint, borders included, in the order they were added: the last one is on top."

	| found |
	found := OrderedCollection new.
	root leavesAtPoint: aPoint into: found.
	^ self valuesInOrder: found
]

{ #category : 'searching' }
CTRTree >> valuesIn: aRectangle [
	"Answer the values whose rectangle shares at least a point with aRectangle, borders included, in the order they were added."

	| found |
	found := OrderedCollection new.
	root leavesTouching: aRectangle into: found.
	^ self valuesInOrder: found
]

{ #category : 'private' }
CTRTree >> valuesInOrder: aCollectionOfLeaves [
	"Answer the values of aCollectionOfLeaves in the order they were added: the last one is the topmost."

	^ (aCollectionOfLeaves asArray sort: [ :a :b | a order < b order ]) collect: [ :each | each object ]
]
