"
I hold one value of a `CTRTree`: the value, its rectangle, and its rank in the order values were added (`order`), which decides who is on top when rectangles overlap. I am immutable: the tree replaces me when a value moves.

## Examples

```
CTRTreeLeaf instanceDefault
```

## Usage

Created by `CTRTree>>add:bounds:` and `CTRTree>>update:bounds:`, kept by the tree in its dictionary and in a `CTRTreeNode`. `includesPoint:` and `touches:` count borders, so a rectangle of size 0 can be found.
"
Class {
	#name : 'CTRTreeLeaf',
	#superclass : 'Object',
	#instVars : [
		'rectangle',
		'order',
		'object'
	],
	#category : 'Containers-RTree',
	#package : 'Containers-RTree'
}

{ #category : 'instances' }
CTRTreeLeaf class >> instanceDefault [
	"A leaf holding the symbol #a in the rectangle from 0@0 to 10@10, added first."

	<sampleInstance>
	^ self object: #a rectangle: (0 @ 0 corner: 10 @ 10) order: 1
]

{ #category : 'instance creation' }
CTRTreeLeaf class >> object: anObject rectangle: aRectangle order: anInteger [

	^ self new setObject: anObject rectangle: aRectangle order: anInteger
]

{ #category : 'testing' }
CTRTreeLeaf >> includesPoint: aPoint [
	"Answer whether aPoint lies in my rectangle or on its border."

	^ aPoint >= rectangle origin and: [ aPoint <= rectangle corner ]
]

{ #category : 'accessing' }
CTRTreeLeaf >> object [
	"Answer the value of the tree I hold."

	^ object
]

{ #category : 'accessing' }
CTRTreeLeaf >> order [
	"Answer when I was added: values found are answered in this order, the last added being the topmost."

	^ order
]

{ #category : 'printing' }
CTRTreeLeaf >> printOn: aStream [

	super printOn: aStream.
	aStream
		nextPut: $(;
		print: object;
		nextPutAll: ' in ';
		print: rectangle;
		nextPut: $)
]

{ #category : 'accessing' }
CTRTreeLeaf >> rectangle [

	^ rectangle
]

{ #category : 'initialization' }
CTRTreeLeaf >> setObject: anObject rectangle: aRectangle order: anInteger [

	object := anObject.
	rectangle := aRectangle.
	order := anInteger
]

{ #category : 'testing' }
CTRTreeLeaf >> touches: aRectangle [
	"Answer whether my rectangle and aRectangle share at least a point, borders included."

	^ rectangle origin <= aRectangle corner and: [ aRectangle origin <= rectangle corner ]
]
