import { ChangeDetectionStrategy, Component, effect, forwardRef, input } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import type * as Monaco from 'monaco-editor';

import { BaseEditor } from './base-editor';
import { NgxEditorModel } from './types';

declare const monaco: typeof Monaco;

@Component({
  standalone: true,
  selector: 'ngx-monaco-editor',
  template: '<div class="editor-container" #editorContainer></div>',
  styles: [`
      :host {
          display: block;
          height: 200px;
      }

      .editor-container {
          width: 100%;
          height: 98%;
      }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{
    provide: NG_VALUE_ACCESSOR,
    useExisting: forwardRef(() => EditorComponent),
    multi: true
  }]
})
export class EditorComponent extends BaseEditor<Monaco.editor.IStandaloneCodeEditor> implements ControlValueAccessor {
  private _value = '';
  private _disabled = false;
  /** True while writeValue() updates the editor. */
  private _writing = false;

  readonly options = input<Monaco.editor.IStandaloneEditorConstructionOptions>({});
  readonly model = input<NgxEditorModel>();

  propagateChange = (_: any) => {};
  onTouched = () => {};

  constructor() {
    super();
    // Re-create the editor whenever the options or model inputs change.
    effect(() => {
      this.options();
      this.model();
      if (this._editor) {
        this.reinit();
      }
    });
  }

  writeValue(value: any): void {
    this._value = value || '';
    // Fix for value change while dispose in process.
    setTimeout(() => {
      // Skip if unchanged: setValue() resets the cursor and undo history.
      if (this._editor && !this.model() && this._editor.getValue() !== this._value) {
        this._writing = true;
        try {
          this._editor.setValue(this._value);
        } finally {
          this._writing = false;
        }
      }
    });
  }

  registerOnChange(fn: any): void {
    this.propagateChange = fn;
  }

  registerOnTouched(fn: any): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this._disabled = isDisabled;
    // Apply immediately to a live editor instead of waiting for a re-init.
    this._editor?.updateOptions({ readOnly: isDisabled || !!this.options().readOnly });
  }

  /** Change the global monaco theme (e.g. `'vs-dark'`). */
  setTheme(themeName: string): void {
    monaco.editor.setTheme(themeName);
  }

  protected initMonaco(): void {
    // Component was destroyed while monaco was still loading.
    if (this.destroyRef.destroyed) return;

    const options: Monaco.editor.IStandaloneEditorConstructionOptions = {
      ...this.config.defaultOptions,
      ...this.options()
    };
    if (this._disabled) {
      options.readOnly = true;
    }

    const modelInput = this.model();
    if (modelInput) {
      const existing = modelInput.uri ? monaco.editor.getModel(modelInput.uri as Monaco.Uri) : null;
      if (existing) {
        existing.setValue(this._value);
        options.model = existing;
      } else {
        const created = monaco.editor.createModel(
          modelInput.value,
          modelInput.language,
          modelInput.uri as Monaco.Uri | undefined
        );
        this._models.push(created);
        options.model = created;
      }
    }

    const container = this.editorContainer().nativeElement;
    this._editor = this.createInZone(() => monaco.editor.create(container, options));

    if (!options.model) {
      this._editor!.setValue(this._value);
    }

    this._listeners.push(
      this._editor!.onDidChangeModelContent(() => {
        // Ignore our own writeValue(), or the form turns dirty.
        if (this._writing) return;
        const value = this._editor!.getValue();
        // value is not propagated to parent when executing outside zone.
        this.zone.run(() => {
          this.propagateChange(value);
          this._value = value;
        });
      })
    );

    this._listeners.push(
      this._editor!.onDidBlurEditorWidget(() => {
        this.onTouched();
      })
    );

    this.listenToWindowResize();
    this.onInit.emit(this._editor!);
  }
}
