"
I am a k-d tree: a binary tree that stores points of a k-dimensional space (2D map coordinates, 3D positions, ...) and finds the points nearest to a query point without comparing it with every stored point. Each level of the tree splits the space on one coordinate, cycling through the coordinates.

I grow one point at a time: `add:` and `addAll:` insert points, `includes:` tests whether a point is stored, `nearest:` answers the closest point and `nearest:k:` the k closest points, nearest first. My nodes are `CTKDTreeNode`s.

## Examples

```
CTKDTree exampleNearestNeighbours
```

## Design Rationale

- I am the dynamic k-d tree of this package. `CTBalancedKDTree`, imported from PolyMath, is the alternative: it is built once from all its points with `withAll:`, is always balanced and has no `add:`, and its subclass `CTIndexedKDTree` answers the indices of the neighbours and their distances. Use me for a set of points that changes over time and for a collection-like API; use `CTBalancedKDTree` for a fixed set of points that is searched many times.
- I insert each point at a leaf and never rebalance, so my shape depends on the insertion order: in random order searches stay around O(log N), already sorted points degrade them towards O(N).
- I keep duplicates: adding the same point twice creates two nodes.

## Usage

- My clients create me with `new` (2 dimensions) or `new dimensions: k`, then send me `add:` or `addAll:`. A point is a sequenceable collection of k numbers, such as `#(2 3)`.
- I am mutable and not safe to change from several processes at the same time. Points cannot be removed.

## Invariants and Assumptions

- Every point has exactly `dimensions` coordinates: `add:`, `includes:` and `nearest:` fail on an assertion otherwise (`nearest:k:` does not check).
- On an empty tree, `nearest:` answers `nil` and `nearest:k:` an empty collection.

"
Class {
	#name : 'CTKDTree',
	#superclass : 'Object',
	#instVars : [
		'root',
		'dimensions',
		'size'
	],
	#category : 'Containers-KDTree',
	#package : 'Containers-KDTree'
}

{ #category : 'examples' }
CTKDTree class >> exampleNearestNeighbours [
	"The two points of instanceSixPoints nearest to (9, 2): #(8 1) and #(7 2)."

	<example>
	^ (self instanceSixPoints nearest: #( 9 2 ) k: 2) inspect

]

{ #category : 'instances' }
CTKDTree class >> instanceSixPoints [
	"A 2D tree with six points."

	<sampleInstance>
	^ self new
		  addAll: #( #( 2 3 ) #( 5 4 ) #( 9 6 ) #( 4 7 ) #( 8 1 ) #( 7 2 ) );
		  yourself

]

{ #category : 'adding' }
CTKDTree >> add: aPoint [
	self assert: [ aPoint size = dimensions ] description: 'Point dimensions must match tree dimensions'.
	
	root ifNil: [ 
		root := CTKDTreeNode new point: aPoint axis: 1.
		size := size + 1.
		^ self 
	].
	
	self insert: aPoint at: root.
	size := size + 1.
]

{ #category : 'adding' }
CTKDTree >> addAll: aCollection [
	"Add all elements from the given collection to the tree"
	aCollection do: [ :each | self add: each ].
	^ self
]

{ #category : 'accessing' }
CTKDTree >> dimensions: anInteger [
	dimensions := anInteger
]

{ #category : 'searching' }
CTKDTree >> includes: aPoint [
	self assert: [ aPoint size = dimensions ] description: 'Point dimensions must match tree dimensions'.
	root ifNil: [ ^ false ].
	^ self search: aPoint at: root
]

{ #category : 'initialization' }
CTKDTree >> initialize [
	super initialize.
	size := 0.
	root := nil.
	dimensions := 2. "Default to 2D"
]

{ #category : 'private' }
CTKDTree >> insert: aPoint at: aNode [
	| currentAxis nextAxis goesLeft |
	currentAxis := aNode axis.
	"Rotate the axis"
	nextAxis := (currentAxis \\ dimensions) + 1.
	
	goesLeft := (aPoint at: currentAxis) < (aNode point at: currentAxis).
	
	goesLeft 
		ifTrue: [
			aNode left 
				ifNil: [ aNode left: (CTKDTreeNode new point: aPoint axis: nextAxis) ]
				ifNotNil: [ self insert: aPoint at: aNode left ] ]
		ifFalse: [
			aNode right 
				ifNil: [ aNode right: (CTKDTreeNode new point: aPoint axis: nextAxis) ]
				ifNotNil: [ self insert: aPoint at: aNode right ] ]
]

{ #category : 'testing' }
CTKDTree >> isEmpty [
	^ size = 0
]

{ #category : 'searching' }
CTKDTree >> nearest: aPoint [
	self assert: [ aPoint size = dimensions ] description: 'Point dimensions must match tree dimensions'.
	root ifNil: [ ^ nil ].
	^ (self nearest: aPoint at: root bestNode: root) point
]

{ #category : 'private' }
CTKDTree >> nearest: targetPoint at: currentNode bestNode: currentBest [
	| currentAxis goesLeft best axisDistance currentDistance bestDistance |
	
	currentNode ifNil: [ ^ currentBest ].
	
	best := currentBest.
	currentDistance := self squaredDistanceBetween: targetPoint and: currentNode point.
	bestDistance := self squaredDistanceBetween: targetPoint and: best point.
	
	"Update best if the current node is closer"
	currentDistance < bestDistance ifTrue: [ best := currentNode ].
	
	currentAxis := currentNode axis.
	goesLeft := (targetPoint at: currentAxis) < (currentNode point at: currentAxis).
	
	"Explore the most promising branch first"
	best := goesLeft 
		ifTrue: [ self nearest: targetPoint at: currentNode left bestNode: best ]
		ifFalse: [ self nearest: targetPoint at: currentNode right bestNode: best ].
		
	"Unwind and check if we need to explore the other branch"
	bestDistance := self squaredDistanceBetween: targetPoint and: best point.
	axisDistance := (targetPoint at: currentAxis) - (currentNode point at: currentAxis).
	
	"If the distance to the splitting plane is less than our best distance, a closer point might exist on the other side"
	(axisDistance * axisDistance) < bestDistance ifTrue: [
		best := goesLeft 
			ifTrue: [ self nearest: targetPoint at: currentNode right bestNode: best ]
			ifFalse: [ self nearest: targetPoint at: currentNode left bestNode: best ]
	].
	
	^ best
]

{ #category : 'searching' }
CTKDTree >> nearest: aPoint k: maxNeighbors [
	| results |
	"Acts as a bounded Max Heap, We store associations of (SquaredDistance -> Point)"
	 "Sorting descending ensures the furthest worst point is always at the first index"
	results := SortedCollection sortBlock: [ :a :b | a key > b key ].
	
	root ifNotNil: [ 
		self nearest: aPoint k: maxNeighbors node: root depth: 1 results: results ].
	
	"Reverse the results at the end so the absolute closest point is first"
	^ results reverse collect: [ :assoc | assoc value ]
]

{ #category : 'private' }
CTKDTree >> nearest: targetPoint k: maxNeighbors node: aNode depth: currentDepth results: results [
	| axis dist axisDist nextNode otherNode worstDistance |
	
	aNode ifNil: [ ^ self ].
	
	dist := self squaredDistanceBetween: targetPoint and: aNode point.
	
	"Manage the K-sized bounded collection"
	results size < maxNeighbors ifTrue: [ 
		results add: (dist -> aNode point).
	] ifFalse: [ 
		worstDistance := results first key.
		dist < worstDistance ifTrue: [ 
			results removeFirst. "Evict the furthest point"
			results add: (dist -> aNode point).
		].
	].
	
	"Determine splitting axis and distances"
	axis := ((currentDepth - 1) \\ dimensions) + 1.
	axisDist := (targetPoint at: axis) - (aNode point at: axis).
	
	axisDist < 0 
		ifTrue: [ nextNode := aNode left. otherNode := aNode right ]
		ifFalse: [ nextNode := aNode right. otherNode := aNode left ].
		
	"Traverse the most promising branch first"
	self nearest: targetPoint k: maxNeighbors node: nextNode depth: currentDepth + 1 results: results.
	
	"Does the bounding box intersect the splitting plane?"
	(results size < maxNeighbors or: [ (axisDist * axisDist) < results first key ]) ifTrue: [ 
		self nearest: targetPoint k: maxNeighbors node: otherNode depth: currentDepth + 1 results: results.
	].
]

{ #category : 'accessing' }
CTKDTree >> root [
	^ root
]

{ #category : 'private' }
CTKDTree >> search: aPoint at: aNode [
	| currentAxis goesLeft |
	aNode ifNil: [ ^ false ].
	
	"Exact match found"
	aNode point = aPoint ifTrue: [ ^ true ].
	
	currentAxis := aNode axis.
	goesLeft := (aPoint at: currentAxis) < (aNode point at: currentAxis).
	
	^ goesLeft 
		ifTrue: [ self search: aPoint at: aNode left ]
		ifFalse: [ self search: aPoint at: aNode right ]
]

{ #category : 'accessing' }
CTKDTree >> size [
	^ size
]

{ #category : 'private' }
CTKDTree >> squaredDistanceBetween: point1 and: point2 [
	| sum diff |
	sum := 0.
	1 to: dimensions do: [ :i |
		diff := (point1 at: i) - (point2 at: i).
		sum := sum + (diff * diff)
	].
	^ sum
]
