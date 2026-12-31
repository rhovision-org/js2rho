"
I am the empty tree of a `CTRTree`: searches find nothing below me, and adding a leaf answers a `CTRTreeNode` holding it. See `CTRTreeAbstractNode`.
"
Class {
	#name : 'CTRTreeNilNode',
	#superclass : 'CTRTreeAbstractNode',
	#category : 'Containers-RTree',
	#package : 'Containers-RTree'
}

{ #category : 'adding' }
CTRTreeNilNode >> addLeaf: aLeaf [

	^ CTRTreeNode leaf: aLeaf
]
