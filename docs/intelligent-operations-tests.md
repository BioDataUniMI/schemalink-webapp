# Intelligent operations regression report

29 December 2026 · Qwen 3.5 35B via Ollama · OpenAI embeddings · ChromaDB

Each column uses a two-class schema with one association, a class attribute and
a relationship attribute. The scenarios cover Author writes Book, City located
in Country and Invoice billed to Customer. The free edit requests added a Review
class with a text attribute. Generate used a new schema prompt for each domain.

The 132 cases include 110 applied edits, 13 unchanged diagrams and 9 text
explanations. The results describe behavior, not a judgment of domain accuracy.
The test exercised SchemaLink's prompt builder and API handlers with real model
requests. The initial run had seven server errors. Cases affected by changed
prompts or those errors were rerun. The recorded model outputs were replayed
through the updated handlers with retrieval mocked, then through the browser
callbacks with the local ontology catalog (297 entries). Explanations were
checked for nonempty text and correct routing. These tests bypass account,
subscription and usage tracking. They do not test the separate Extract engine.

For each of the 123 editing scenarios a second browser check returned the
original schema. Each triggered one warning without replacing the graph.
The automated GptModal tests also cover reordered YAML, valid changes and
invalid YAML. A passing test does not guarantee future model outputs.

| Operation | Author / Book | City / Country | Invoice / Customer |
| --- | --- | --- | --- |
| `AddClassSimilarToClass` | Applied | Applied | Unchanged |
| `AddAttributesToClass` | Applied | Applied | Applied |
| `AddAttributesDescription` | Applied | Applied | Applied |
| `AddParentClass` | Applied | Applied | Applied |
| `AddChildClass` | Applied | Applied | Applied |
| `AddClassAssociatedToClass` | Applied | Applied | Applied |
| `AnnotateClassOntology` | Unchanged | Unchanged | Applied |
| `AnnotateClassExample` | Applied | Applied | Applied |
| `AnnotateClassDescription` | Applied | Applied | Applied |
| `FixClassName` | Applied | Applied | Applied |
| `FixClassDescription` | Applied | Applied | Applied |
| `FixClassAttributesName` | Applied | Applied | Unchanged |
| `FixClassAttributesDescription` | Applied | Applied | Applied |
| `FixClassAttributesType` | Applied | Unchanged | Unchanged |
| `FixClassOntology` | Applied | Applied | Applied |
| `FixClassExample` | Applied | Applied | Applied |
| `ReifyClass` | Applied | Applied | Applied |
| `ExplainClass` | Explanation | Explanation | Explanation |
| `AddAttributesToRelationship` | Applied | Applied | Applied |
| `AddRelationshipAttributesDescription` | Applied | Applied | Applied |
| `AnnotateRelationshipOntology` | Applied | Applied | Applied |
| `AnnotateRelationshipExample` | Applied | Applied | Applied |
| `AnnotateRelationshipDescription` | Applied | Applied | Applied |
| `FixRelationshipName` | Unchanged | Unchanged | Applied |
| `FixRelationshipDescription` | Applied | Applied | Applied |
| `FixRelationshipAttributesName` | Applied | Unchanged | Applied |
| `FixRelationshipAttributesType` | Unchanged | Unchanged | Unchanged |
| `FixRelationshipOntology` | Applied | Applied | Applied |
| `FixRelationshipExample` | Applied | Applied | Applied |
| `FixRelationshipCardinality` | Applied | Applied | Applied |
| `ExplainRelationship` | Explanation | Explanation | Explanation |
| `AddClassesSimilarToEntities` | Applied | Applied | Applied |
| `AddAssociationsSimilarToEntities` | Applied | Applied | Applied |
| `AnnotateSubschemaOntology` | Applied | Applied | Applied |
| `AnnotateSubschemaExample` | Applied | Applied | Applied |
| `AnnotateSubschemaDescription` | Applied | Applied | Applied |
| `FixClassesAndAssociationsName` | Unchanged | Applied | Applied |
| `FixClassesAndAssociationsDescription` | Applied | Applied | Applied |
| `FixSubschemaOntology` | Applied | Applied | Applied |
| `FixSubschemaExample` | Applied | Applied | Applied |
| `FixSubschemaCardinalities` | Applied | Applied | Applied |
| `ExplainEntities` | Explanation | Explanation | Explanation |
| `OpenGPTDialog` | Applied | Applied | Applied |
| `Generate` | Applied | Applied | Applied |

## Interpretation

An unchanged diagram can be a valid result. For example, some generated
relationship names matched the original. Some ontology suggestions were
absent from the catalog. In the Invoice case, AddClassSimilarToClass returned
a relationship instead of a new class and the original diagram was preserved.
All three FixRelationshipAttributesType cases kept the date attribute as a date.
Both cardinality operations allow equal bounds, including 1..1. New association
endpoints must have a resolvable parent and a description or defined attributes.

## Repeat the offline checks

From the API directory, run `python -m unittest test_schema_operations test_llm_provider`
in the configured development environment. From `schemalink-webapp/apps/arrows-ts`,
run `../../node_modules/.bin/vitest run --threads=false src/components/GptModal.spec.ts`.
Neither command needs a live model.
